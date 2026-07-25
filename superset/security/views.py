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
"""Views for security-related configuration (e.g. dashboard access by role)."""

from flask_appbuilder import expose
from flask_appbuilder.security.decorators import has_access, permission_name

from superset.extensions import security_manager
from superset.superset_typing import FlaskResponse
from superset.views.base import BaseSupersetView


class DashboardAccessView(BaseSupersetView):
    """
    Configure dashboard-level access for roles. When a role has no dashboard
    restriction (or "All dashboards"), users with that role see all dashboards
    allowed by their dataset permissions. When specific dashboards are selected,
    users see only those dashboards.
    """

    route_base = "/dashboardaccess"
    class_permission_name = "Dashboard Access"
    method_permission_name = {"list": "can_edit"}

    @expose("/list/")
    @has_access
    @permission_name("can_edit")
    def list(self) -> FlaskResponse:
        roles = (
            security_manager.get_session.query(security_manager.role_model)
            .order_by(security_manager.role_model.name)
            .all()
        )
        return self.render_template(
            "superset/dashboard_access.html",
            roles=[{"id": r.id, "name": r.name} for r in roles],
        )
