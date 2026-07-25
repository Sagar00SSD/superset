/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/** Viz types that use ECharts timeseries data zoom (slider / window controls). */
const ECHARTS_TIMESERIES_DATA_ZOOM_VIZ_TYPES = new Set([
  'echarts_timeseries',
  'echarts_timeseries_bar',
  'echarts_timeseries_line',
  'echarts_timeseries_smooth',
  'echarts_timeseries_scatter',
  'echarts_timeseries_step',
  'echarts_area',
  'mixed_timeseries',
]);

export function supportsDashboardEchartsDataZoom(vizType: string): boolean {
  return ECHARTS_TIMESERIES_DATA_ZOOM_VIZ_TYPES.has(vizType);
}

/** ECharts bar chart: optional session-only category order from the chart menu. */
export function supportsDashboardBarCategoryOrder(vizType: string): boolean {
  return vizType === 'echarts_timeseries_bar';
}
