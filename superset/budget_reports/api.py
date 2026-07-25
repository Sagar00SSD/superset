# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under this License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
import io
import logging
import os
import zipfile
from typing import Any

import requests
from flask import Response, request, current_app, g
from flask_appbuilder.api import expose, safe
from flask_jwt_extended.exceptions import NoAuthorizationError

from superset import db, security_manager
from superset.extensions import event_logger
from superset.models.budget_report_settings import BudgetReportSettings
from superset.views.base_api import BaseSupersetApi, statsd_metrics

logger = logging.getLogger(__name__)


class BudgetReportsRestApi(BaseSupersetApi):
    """
    API for generating and downloading budget reports
    """

    resource_name = "budget_reports"
    openapi_spec_tag = "Budget Reports"
    allow_browser_login = True

    @expose("/dashboard/<int:dashboard_id>/setting", methods=("GET",))
    @safe
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.dashboard_setting",
        log_to_statsd=False,
    )
    def dashboard_setting(self, dashboard_id: int) -> Response:
        """Get budget report setting for a specific dashboard (public endpoint).
        ---
        get:
          summary: Get dashboard budget report setting
          description: >-
            Returns the budget report setting for a specific dashboard.
            This endpoint is public and does not require admin permissions.
            It only returns enabled settings to determine if the download button should be shown.
          parameters:
            - in: path
              name: dashboard_id
              schema:
                type: integer
              required: true
              description: Dashboard ID
          responses:
            200:
              description: Dashboard setting information
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      result:
                        type: object
                        properties:
                          enabled:
                            type: boolean
                          filter_name:
                            type: string
                          exists:
                            type: boolean
            404:
              description: No setting found for this dashboard
            500:
              $ref: '#/components/responses/500'
        """
        try:
            # Check authentication manually (like CurrentUserRestApi does)
            if g.user is None or g.user.is_anonymous:
                return self.response_401()
        except NoAuthorizationError:
            return self.response_401()

        try:
            # Check if service is enabled
            service_enabled = os.getenv(
                "BUDGET_REPORT_SERVICE_ENABLED",
                str(current_app.config.get("BUDGET_REPORT_SERVICE_ENABLED", "false")),
            ).lower() == "true"

            if not service_enabled:
                return self.response(404, message="Budget Report Service is disabled")

            # Query for enabled setting for this dashboard
            # Only return enabled settings - this is a public endpoint
            setting = (
                db.session.query(BudgetReportSettings)
                .filter(
                    BudgetReportSettings.dashboard_id == dashboard_id,
                    BudgetReportSettings.enabled == True,  # noqa: E712
                )
                .first()
            )

            if not setting:
                return self.response(404, message="No enabled setting found for this dashboard")

            return self.response(
                200,
                result={
                    "enabled": setting.enabled,
                    "filter_name": setting.filter_name,
                    "exists": True,
                },
            )
        except Exception as ex:
            logger.exception("Unexpected error in dashboard_setting")
            return self.response(500, message=str(ex))

    @expose("/export/", methods=("POST",))
    @safe
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.export",
        log_to_statsd=False,
    )
    def export(self) -> Response:
        """Export budget report as Excel file.
        ---
        post:
          summary: Export budget report
          description: >-
            Generates and downloads a budget report Excel file from the Budget Report Service.
            The service will check user permissions based on roles.
          requestBody:
            required: true
            content:
              application/json:
                schema:
                  type: object
                  properties:
                    budget_name:
                      type: string
                      description: Name of the budget to export
          responses:
            200:
              description: Excel file
              content:
                application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
                  schema:
                    type: string
                    format: binary
            400:
              $ref: '#/components/responses/400'
            401:
              $ref: '#/components/responses/401'
            403:
              $ref: '#/components/responses/403'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            # Check authentication manually (like CurrentUserRestApi does)
            if g.user is None or g.user.is_anonymous:
                return self.response_401()
        except NoAuthorizationError:
            return self.response_401()

        try:
            # Get request data
            data = request.get_json()
            if not data or "budget_name" not in data:
                return self.response(400, message="budget_name is required")

            budget_name = data["budget_name"]

            # Get current user and roles (g.user is already checked above)
            user = g.user
            if not user:
                return self.response_401()

            # Get user roles
            user_roles = [role.name for role in user.roles]

            # Get microservice URL from config
            service_url = os.getenv(
                "BUDGET_REPORT_SERVICE_URL",
                current_app.config.get("BUDGET_REPORT_SERVICE_URL", "http://localhost:3000"),
            )

            if not service_url:
                logger.error("BUDGET_REPORT_SERVICE_URL not configured")
                return self.response(
                    500, message="Budget Report Service is not configured"
                )

            # Check if service is enabled
            service_enabled = os.getenv(
                "BUDGET_REPORT_SERVICE_ENABLED",
                str(current_app.config.get("BUDGET_REPORT_SERVICE_ENABLED", "false")),
            ).lower() == "true"

            if not service_enabled:
                return self.response(400, message="Budget Report Service is disabled")

            # Prepare request to microservice
            microservice_url = f"{service_url}/reports/export"
            payload = {
                "budget_name": budget_name,
                "user": {
                    "user_id": user.id,
                    "username": user.username,
                    "email": user.email or "",
                    "roles": user_roles,
                },
            }

            # Call microservice
            logger.info(
                f"Calling Budget Report Service: {microservice_url} for budget: {budget_name}"
            )
            response = requests.post(
                microservice_url,
                json=payload,
                timeout=300,  # 5 minutes timeout for large reports
                stream=True,
            )

            if response.status_code in (200, 201):
                # Return the Excel file (accept both 200 OK and 201 Created)
                return Response(
                    response.content,
                    mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={
                        "Content-Disposition": f'attachment; filename="{budget_name}_budget_report.xlsx"'
                    },
                )
            elif response.status_code == 403:
                return self.response(
                    403, message="You do not have permission to download this budget report"
                )
            elif response.status_code == 404:
                return self.response(
                    404, message=f"Budget '{budget_name}' not found"
                )
            else:
                error_msg = "Failed to generate budget report"
                try:
                    # Only try to parse as JSON if content-type indicates JSON
                    content_type = response.headers.get('Content-Type', '')
                    if 'application/json' in content_type:
                        error_data = response.json()
                        if "message" in error_data:
                            error_msg = error_data["message"]
                    else:
                        # For non-JSON responses, use status code and text
                        error_msg = f"Service returned status {response.status_code}"
                        if response.text and len(response.text) < 500:  # Only include short text
                            error_msg += f": {response.text[:200]}"
                except Exception:
                    error_msg = f"Service returned status {response.status_code}"

                logger.error(
                    f"Budget Report Service error: {response.status_code} - {error_msg}"
                )
                return self.response(500, message=error_msg)

        except requests.exceptions.RequestException as e:
            logger.exception("Error calling Budget Report Service")
            return self.response(
                500, message=f"Failed to connect to Budget Report Service: {str(e)}"
            )
        except Exception as ex:
            logger.exception("Unexpected error in export")
            return self.response(500, message=str(ex))

    @expose("/export/partial/", methods=("POST",))
    @safe
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.export_partial",
        log_to_statsd=False,
    )
    def export_partial(self) -> Response:
        """Export selected budget reports as a ZIP file.
        ---
        post:
          summary: Export selected budget reports as ZIP
          description: >-
            Generates Excel files for the specified budget names and returns them
            bundled in a ZIP archive. RBAC is enforced per budget by the microservice.
          requestBody:
            required: true
            content:
              application/json:
                schema:
                  type: object
                  properties:
                    budget_names:
                      type: array
                      items:
                        type: string
                      description: List of budget names to export
          responses:
            200:
              description: ZIP file containing selected budget Excel reports
              content:
                application/zip:
                  schema:
                    type: string
                    format: binary
            400:
              $ref: '#/components/responses/400'
            401:
              $ref: '#/components/responses/401'
            403:
              $ref: '#/components/responses/403'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            if g.user is None or g.user.is_anonymous:
                return self.response_401()
        except NoAuthorizationError:
            return self.response_401()

        try:
            data = request.get_json()
            if not data or "budget_names" not in data:
                return self.response(400, message="budget_names is required")

            budget_names = data["budget_names"]
            if not isinstance(budget_names, list) or len(budget_names) == 0:
                return self.response(400, message="budget_names must be a non-empty list")

            service_url = os.getenv(
                "BUDGET_REPORT_SERVICE_URL",
                current_app.config.get("BUDGET_REPORT_SERVICE_URL", "http://localhost:3000"),
            )
            if not service_url:
                return self.response(500, message="Budget Report Service is not configured")

            service_enabled = os.getenv(
                "BUDGET_REPORT_SERVICE_ENABLED",
                str(current_app.config.get("BUDGET_REPORT_SERVICE_ENABLED", "false")),
            ).lower() == "true"

            if not service_enabled:
                return self.response(400, message="Budget Report Service is disabled")

            user = g.user
            user_roles = [role.name for role in user.roles]

            payload = {
                "budget_names": budget_names,
                "user": {
                    "user_id": user.id,
                    "username": user.username,
                    "email": user.email or "",
                    "roles": user_roles,
                },
            }

            logger.info(
                "Calling Budget Report Service for partial export: %s budgets",
                len(budget_names),
            )
            response = requests.post(
                f"{service_url}/reports/export",
                json=payload,
                timeout=300,
                stream=True,
            )

            if response.status_code in (200, 201):
                return Response(
                    response.content,
                    mimetype="application/zip",
                    headers={
                        "Content-Disposition": 'attachment; filename="budget_reports.zip"'
                    },
                )
            elif response.status_code == 403:
                return self.response(
                    403,
                    message="You do not have permission to download one or more of these budget reports",
                )
            elif response.status_code == 404:
                return self.response(404, message="One or more budgets not found")
            else:
                error_msg = f"Service returned status {response.status_code}"
                try:
                    content_type = response.headers.get("Content-Type", "")
                    if "application/json" in content_type:
                        error_data = response.json()
                        if "message" in error_data:
                            error_msg = error_data["message"]
                except Exception:
                    pass
                logger.error(
                    "Budget Report Service error: %s - %s",
                    response.status_code,
                    error_msg,
                )
                return self.response(500, message=error_msg)

        except requests.exceptions.RequestException as e:
            logger.exception("Error calling Budget Report Service")
            return self.response(
                500, message=f"Failed to connect to Budget Report Service: {str(e)}"
            )
        except Exception as ex:
            logger.exception("Unexpected error in export_partial")
            return self.response(500, message=str(ex))

    @expose("/export/all/", methods=("POST",))
    @safe
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.export_all",
        log_to_statsd=False,
    )
    def export_all(self) -> Response:
        """Export all available budget reports as a ZIP file.
        ---
        post:
          summary: Export all budget reports as ZIP
          description: >-
            Fetches all budget names that have data, generates an Excel file for each,
            and returns them bundled in a ZIP archive.
          responses:
            200:
              description: ZIP file containing all budget Excel reports
              content:
                application/zip:
                  schema:
                    type: string
                    format: binary
            401:
              $ref: '#/components/responses/401'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            if g.user is None or g.user.is_anonymous:
                return self.response_401()
        except NoAuthorizationError:
            return self.response_401()

        try:
            service_url = os.getenv(
                "BUDGET_REPORT_SERVICE_URL",
                current_app.config.get("BUDGET_REPORT_SERVICE_URL", "http://localhost:3000"),
            )
            if not service_url:
                return self.response(500, message="Budget Report Service is not configured")

            service_enabled = os.getenv(
                "BUDGET_REPORT_SERVICE_ENABLED",
                str(current_app.config.get("BUDGET_REPORT_SERVICE_ENABLED", "false")),
            ).lower() == "true"

            if not service_enabled:
                return self.response(400, message="Budget Report Service is disabled")

            user = g.user
            user_roles = [role.name for role in user.roles]

            # Fetch all available budget names from microservice
            budgets_response = requests.get(
                f"{service_url}/reports/budgets",
                timeout=30,
            )
            if budgets_response.status_code != 200:
                return self.response(
                    500, message="Failed to fetch budget names from service"
                )

            budget_names = budgets_response.json().get("budgets", [])
            if not budget_names:
                return self.response(404, message="No budgets with data found")

            user_payload = {
                "user_id": user.id,
                "username": user.username,
                "email": user.email or "",
                "roles": user_roles,
            }

            # Build ZIP in memory
            zip_buffer = io.BytesIO()
            generated_count = 0
            with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                for budget_name in budget_names:
                    try:
                        resp = requests.post(
                            f"{service_url}/reports/export",
                            json={"budget_name": budget_name, "user": user_payload},
                            timeout=300,
                        )
                        if resp.status_code in (200, 201):
                            safe_name = (
                                budget_name
                                .replace("/", "_")
                                .replace("\\", "_")
                                .replace(":", "_")
                                .replace("*", "_")
                                .replace("?", "_")
                                .replace('"', "_")
                                .replace("<", "_")
                                .replace(">", "_")
                                .replace("|", "_")
                            )
                            zf.writestr(f"{safe_name}_budget_report.xlsx", resp.content)
                            generated_count += 1
                        else:
                            logger.warning(
                                "Skipping budget '%s': service returned %s",
                                budget_name,
                                resp.status_code,
                            )
                    except Exception:
                        logger.exception("Failed to generate report for budget '%s'", budget_name)

            if generated_count == 0:
                return self.response(404, message="No budget reports could be generated")

            zip_buffer.seek(0)
            return Response(
                zip_buffer.read(),
                mimetype="application/zip",
                headers={
                    "Content-Disposition": 'attachment; filename="all_budget_reports.zip"'
                },
            )

        except requests.exceptions.RequestException as e:
            logger.exception("Error calling Budget Report Service")
            return self.response(
                500, message=f"Failed to connect to Budget Report Service: {str(e)}"
            )
        except Exception as ex:
            logger.exception("Unexpected error in export_all")
            return self.response(500, message=str(ex))

