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
"""Budget Report Settings model for storing dashboard download configurations"""

from flask_appbuilder import Model
from sqlalchemy import Column, ForeignKey, Integer, String, Boolean
from sqlalchemy.orm import relationship

from superset.models.helpers import AuditMixinNullable


class BudgetReportSettings(Model, AuditMixinNullable):
    """Model for storing budget report download settings per dashboard"""

    __tablename__ = "budget_report_settings"
    
    id = Column(Integer, primary_key=True)
    dashboard_id = Column(Integer, ForeignKey("dashboards.id"), nullable=False, unique=True)
    filter_name = Column(String(250), nullable=False, comment="Name of the filter that represents budget_name")
    enabled = Column(Boolean, default=True, nullable=False)
    
    # Relationship to dashboard (using string reference to avoid circular import)
    dashboard = relationship("Dashboard", foreign_keys=[dashboard_id])

    def __repr__(self) -> str:
        return f"BudgetReportSettings(dashboard_id={self.dashboard_id}, filter_name={self.filter_name})"

