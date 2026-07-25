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
import csv
import io
import json as json_lib
from datetime import datetime, timedelta
from urllib.parse import urlparse

from flask import current_app as app, make_response, request
from flask_appbuilder import expose
from flask_appbuilder.hooks import before_request
from flask_appbuilder.models.sqla.interface import SQLAInterface
from flask_appbuilder.security.decorators import has_access
from werkzeug.exceptions import NotFound

import superset.models.core as models
from superset.constants import MODEL_VIEW_RW_METHOD_PERMISSION_MAP, RouteMethod
from superset.extensions import db
from superset.views.base import SupersetModelView

from . import LogMixin

# Maps raw action strings to plain-English labels
_ACTION_LABELS = {
    # Dashboards
    "DashboardRestApi.get": "Viewed Dashboard",
    "DashboardRestApi.get_list": "Viewed Dashboard List",
    "DashboardRestApi.post": "Created Dashboard",
    "DashboardRestApi.put": "Updated Dashboard",
    "DashboardRestApi.delete": "Deleted Dashboard",
    "DashboardRestApi.bulk_delete": "Deleted Multiple Dashboards",
    "DashboardRestApi.export": "Exported Dashboard",
    "DashboardRestApi.import_": "Imported Dashboard",
    "DashboardRestApi.get_charts": "Viewed Dashboard Charts",
    "DashboardRestApi.get_datasets": "Fetched Dashboard Datasets",
    "DashboardRestApi.get_tabs": "Fetched Dashboard Tabs",
    "DashboardRestApi.screenshot": "Took Dashboard Screenshot",
    "DashboardRestApi.thumbnail": "Generated Dashboard Thumbnail",
    "DashboardRestApi.get_embedded": "Viewed Embedded Config",
    "DashboardRestApi.set_embedded": "Set Embedded Config",
    "DashboardRestApi.delete_embedded": "Removed Embedded Config",
    "DashboardRestApi.favorite_status": "Checked Dashboard Favourite",
    "DashboardRestApi.add_favorite": "Favourited Dashboard",
    "DashboardRestApi.remove_favorite": "Unfavourited Dashboard",
    "DashboardRestApi.info": "Fetched Dashboard Metadata",
    "DashboardRestApi.put_filters": "Updated Dashboard Filters",
    "DashboardRestApi.put_colors": "Updated Dashboard Colours",
    "dashboard": "Opened Dashboard",
    # Charts
    "ChartRestApi.get": "Viewed Chart",
    "ChartRestApi.get_list": "Viewed Chart List",
    "ChartRestApi.post": "Created Chart",
    "ChartRestApi.put": "Updated Chart",
    "ChartRestApi.delete": "Deleted Chart",
    "ChartRestApi.bulk_delete": "Deleted Multiple Charts",
    "ChartRestApi.data": "Ran Chart Query",
    "ChartRestApi.export": "Exported Chart",
    "ChartRestApi.import_": "Imported Chart",
    "ChartRestApi.screenshot": "Took Chart Screenshot",
    "ChartRestApi.thumbnail": "Generated Chart Thumbnail",
    "ChartRestApi.warm_up_cache": "Warmed Up Chart Cache",
    "ChartRestApi.favorite_status": "Checked Chart Favourite",
    "ChartRestApi.add_favorite": "Favourited Chart",
    "ChartRestApi.remove_favorite": "Unfavourited Chart",
    "ChartRestApi.info": "Fetched Chart Metadata",
    "slice": "Viewed Chart",
    "explore": "Opened Chart Builder",
    "explore_json": "Ran Chart Builder Query",
    # Datasets
    "DatasetRestApi.get": "Viewed Dataset",
    "DatasetRestApi.get_list": "Viewed Dataset List",
    "DatasetRestApi.post": "Created Dataset",
    "DatasetRestApi.put": "Updated Dataset",
    "DatasetRestApi.delete": "Deleted Dataset",
    "DatasetRestApi.bulk_delete": "Deleted Multiple Datasets",
    "DatasetRestApi.export": "Exported Dataset",
    "DatasetRestApi.import_": "Imported Dataset",
    "DatasetRestApi.duplicate": "Duplicated Dataset",
    "DatasetRestApi.refresh": "Refreshed Dataset",
    "DatasetRestApi.info": "Fetched Dataset Metadata",
    # Databases
    "DatabaseRestApi.get": "Viewed Database",
    "DatabaseRestApi.get_list": "Viewed Database List",
    "DatabaseRestApi.post": "Created Database Connection",
    "DatabaseRestApi.put": "Updated Database Connection",
    "DatabaseRestApi.delete": "Deleted Database Connection",
    "DatabaseRestApi.validate_sql": "Validated SQL",
    "DatabaseRestApi.select_star": "Previewed Table",
    "DatabaseRestApi.export": "Exported Database Config",
    "DatabaseRestApi.import_": "Imported Database Config",
    "DatabaseRestApi.tables": "Browsed Tables",
    "DatabaseRestApi.schemas": "Browsed Schemas",
    "DatabaseRestApi.catalogs": "Browsed Catalogs",
    "DatabaseRestApi.available": "Checked Available Databases",
    "DatabaseRestApi.upload": "Uploaded File to Database",
    # SQL Lab
    "SqlLabRestApi.execute": "Executed SQL Query",
    "SqlLabRestApi.get": "Viewed SQL Lab Results",
    "SqlLabRestApi.format": "Formatted SQL",
    "sqllab_history": "Viewed SQL History",
    # Row Level Security
    "RLSRestApi.get_list": "Viewed RLS Rules",
    "RLSRestApi.get": "Viewed RLS Rule",
    "RLSRestApi.post": "Created RLS Rule",
    "RLSRestApi.put": "Updated RLS Rule",
    "RLSRestApi.delete": "Deleted RLS Rule",
    "RLSRestApi.bulk_delete": "Deleted Multiple RLS Rules",
    # Frontend navigation events (event_name from JSON)
    "mount_dashboard": "Opened Dashboard",
    "mount_explorer": "Opened Chart Builder",
    # Misc
    "warm_up_cache": "Warmed Up Cache",
    "fetch_datasource_metadata": "Fetched Dataset Metadata",
    "welcome": "Visited Home Page",
    "log": "Logged Frontend Event",
    "LogRestApi.post": "Logged Event",
    "LogRestApi.recent_activity": "Viewed Recent Activity",
}


def _label(action: str, json_str: str) -> str:
    """Return a human-readable action label, falling back to the raw value."""
    # Frontend events store the real event name inside JSON
    if action == "log" and json_str:
        try:
            data = json_lib.loads(json_str)
            event_name = data.get("event_name", "")
            if event_name:
                return _ACTION_LABELS.get(event_name, event_name.replace("_", " ").title())
        except (ValueError, TypeError):
            pass
    return _ACTION_LABELS.get(action, action)


def _page(referrer: str) -> str:
    """Extract a short readable page name from a full referrer URL."""
    if not referrer:
        return ""
    try:
        path = urlparse(referrer).path.rstrip("/")
        if not path or path == "/superset/welcome":
            return "Home"
        # /superset/dashboard/5/ → Dashboard
        segments = [s for s in path.split("/") if s]
        if not segments:
            return path
        key = segments[-1] if not segments[-1].isdigit() else (
            segments[-2] if len(segments) > 1 else segments[-1]
        )
        return key.replace("-", " ").replace("_", " ").title()
    except Exception:
        return referrer


class LogModelView(  # pylint: disable=too-many-ancestors
    LogMixin,
    SupersetModelView,
):
    datamodel = SQLAInterface(models.Log)
    include_route_methods = {RouteMethod.LIST, RouteMethod.SHOW, "download_csv"}
    class_permission_name = "Log"
    method_permission_name = {
        **MODEL_VIEW_RW_METHOD_PERMISSION_MAP,
        "download_csv": "read",
    }
    list_template = "superset/models/log/list.html"

    @staticmethod
    def is_enabled() -> bool:
        return app.config["FAB_ADD_SECURITY_VIEWS"] and app.config["SUPERSET_LOG_VIEW"]

    @before_request
    def ensure_enabled(self) -> None:
        if not self.is_enabled():
            raise NotFound()

    @expose("/download/")
    @has_access
    def download_csv(self) -> None:
        from superset.models.dashboard import Dashboard
        from superset.models.slice import Slice

        start_date = request.args.get("start_date", "").strip()
        end_date = request.args.get("end_date", "").strip()

        query = (
            db.session.query(models.Log)
            .outerjoin(models.Log.user)
            .order_by(models.Log.dttm.desc())
        )
        if start_date:
            query = query.filter(
                models.Log.dttm >= datetime.strptime(start_date, "%Y-%m-%d")
            )
        if end_date:
            query = query.filter(
                models.Log.dttm
                < datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)
            )

        # Build lookup dicts to avoid N+1 queries
        dashboard_names = {
            d.id: d.dashboard_title
            for d in db.session.query(Dashboard.id, Dashboard.dashboard_title)
        }
        chart_names = {
            s.id: s.slice_name
            for s in db.session.query(Slice.id, Slice.slice_name)
        }

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "ID", "Username", "Action", "Time",
            "Duration (ms)", "Dashboard", "Chart", "Page",
        ])

        for log in query:
            dttm_str = log.dttm.strftime("%Y-%m-%d %H:%M:%S") if log.dttm else ""

            # Dashboard: prefer name, fall back to ID
            dashboard_val = ""
            if log.dashboard_id:
                dashboard_val = dashboard_names.get(log.dashboard_id) or f"ID {log.dashboard_id}"

            # Chart: prefer name, fall back to ID
            chart_val = ""
            if log.slice_id:
                chart_val = chart_names.get(log.slice_id) or f"ID {log.slice_id}"

            writer.writerow([
                log.id,
                log.user.username if log.user else "",
                _label(log.action or "", log.json or ""),
                dttm_str,
                log.duration_ms or "",
                dashboard_val,
                chart_val,
                _page(log.referrer or ""),
            ])

        filename = "action_logs"
        if start_date:
            filename += f"_from_{start_date}"
        if end_date:
            filename += f"_to_{end_date}"
        filename += ".csv"

        response = make_response(output.getvalue())
        response.headers["Content-Disposition"] = f"attachment; filename={filename}"
        response.headers["Content-Type"] = "text/csv; charset=utf-8"
        return response