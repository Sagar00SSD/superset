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
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
import logging
from typing import Any

from flask import Response
from flask_appbuilder.api import expose, protect, safe
from flask_appbuilder.models.sqla.interface import SQLAInterface

from superset import db
from superset.constants import MODEL_API_RW_METHOD_PERMISSION_MAP, RouteMethod
from superset.budget_report_settings.schemas import (
    get_delete_ids_schema,
    openapi_spec_methods_override,
)
from superset.extensions import event_logger
from superset.models.budget_report_settings import BudgetReportSettings
from superset.models.dashboard import Dashboard
from superset.views.base_api import (
    BaseSupersetModelRestApi,
    statsd_metrics,
)

logger = logging.getLogger(__name__)


class BudgetReportSettingsRestApi(BaseSupersetModelRestApi):
    datamodel = SQLAInterface(BudgetReportSettings)

    include_route_methods = RouteMethod.REST_MODEL_VIEW_CRUD_SET | {
        RouteMethod.RELATED,
        "dashboards",  # Custom endpoint to get list of dashboards
    }
    class_permission_name = "BudgetReportSettings"
    method_permission_name = MODEL_API_RW_METHOD_PERMISSION_MAP

    resource_name = "budget_report_settings"
    allow_browser_login = True

    show_columns = [
        "id",
        "dashboard_id",
        "filter_name",
        "enabled",
        "created_on",
        "changed_on",
        "created_by.id",
        "created_by.first_name",
        "created_by.last_name",
        "changed_by.id",
        "changed_by.first_name",
        "changed_by.last_name",
    ]
    list_columns = [
        "id",
        "dashboard_id",
        "filter_name",
        "enabled",
        "created_on",
        "changed_on",
        "dashboard.dashboard_title",
    ]
    add_columns = ["dashboard_id", "filter_name", "enabled"]
    edit_columns = ["filter_name", "enabled"]
    order_columns = ["dashboard_id", "created_on"]

    apispec_parameter_schemas = {
        "get_delete_ids_schema": get_delete_ids_schema,
    }
    openapi_spec_tag = "Budget Report Settings"
    openapi_spec_methods = openapi_spec_methods_override

    @expose("/dashboards", methods=("GET",))
    @protect()
    @safe
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.dashboards",
        log_to_statsd=False,
    )
    def dashboards(self) -> Response:
        """Get list of all dashboards for selection.
        ---
        get:
          summary: Get list of dashboards
          description: Returns a list of all dashboards with id and title
          responses:
            200:
              description: List of dashboards
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      result:
                        type: array
                        items:
                          type: object
                          properties:
                            id:
                              type: integer
                            dashboard_title:
                              type: string
            401:
              $ref: '#/components/responses/401'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            dashboards = db.session.query(Dashboard).all()
            result = [
                {
                    "id": dashboard.id,
                    "dashboard_title": dashboard.dashboard_title,
                }
                for dashboard in dashboards
            ]
            return self.response(200, result=result)
        except Exception as ex:
            logger.exception(ex)
            return self.response_500(message=str(ex))

