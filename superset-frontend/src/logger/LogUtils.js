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
import {
  makeApi,
  parseCookie,
  computeTime,
  isDatasource,
} from '@superset-ui/core';

// Session timeout is 12 hours
const SESSION_TIMEOUT = 12 * 60 * 60 * 1000;

// Periodically send a heartbeat
const HEARTBEAT_INTERVAL = 60 * 1000;

const BE_HEALTHY_THRESHOLD = 2 * 60 * 1000;

export class Logger {
  static instance;

  constructor({
    eventNames,
    transport = makeApi({ method: 'POST', endpoint: '/superset/log/' }),
    debounceTime = 500,
    isGuestUser = false,
  }) {
    this.eventNames = eventNames || [];
    this.transport = transport;
    this.queue = [];
    this.isGuestUser = isGuestUser;
    this.debounceTime = debounceTime;
    this.lastActivity = new Date();
    this.postMessage = this.postMessage.bind(this);
    this.pulse = this.pulse.bind(this);
    this.add = this.add.bind(this);
    this.reset = this.reset.bind(this);
    this.startOfTime = new Date().getTime();

    if (this.isGuestUser) {
      // guest users should not send log data.
      return;
    }

    if (debounceTime > 0) {
      this.timer = setInterval(() => {
        if (this.queue.length) {
          this.postMessage(this.queue);
          this.reset();
        }
      }, this.debounceTime);
    }
  }

  static getInstance() {
    if (!Logger.instance) {
      // TODO: get config from bootstrap data
      Logger.instance = new Logger({
        isGuestUser: parseCookie().is_guest === 'true',
      });
    }
    return Logger.instance;
  }

  static getTimestamp() {
    return new Date().getTime();
  }

  reset() {
    this.queue = [];
  }

  add(eventName, payload = {}) {
    if (this.isGuestUser || !this.eventNames.includes(eventName)) {
      return;
    }
    const event = {
      eventName,
      ...payload,
    };
    if (this.debounceTime > 0) {
      this.queue.push(event);
    } else {
      this.postMessage([event]);
    }
  }

  postMessage(events) {
    return this.transport({
      postPayload: { events },
    }).catch(err => {
      // eslint-disable-next-line no-console
      console.error(err);
    });
  }

  pulse(eventName) {
    if (this.isGuestUser) {
      return;
    }
    const now = new Date();
    const isBeHealthy =
      eventName === 'short' && now - this.lastActivity < BE_HEALTHY_THRESHOLD;
    // if BE is healthy, no need to send another short heartbeat
    if (!isBeHealthy) {
      this.postMessage([{ eventName }]);
      this.lastActivity = now;
    }
  }
}

export const logger = Logger.getInstance();

let heartbeat;
export function startHeartbeat(
  pulse = logger.pulse,
  interval = HEARTBEAT_INTERVAL,
) {
  if (heartbeat) {
    return;
  }
  pulse('long');
  heartbeat = setInterval(() => {
    pulse('short');
  }, interval);
}

export function LoggerConfig() {
  return {
    SESSION_TIMEOUT,
  };
}

export const LOG_EVENT_TYPE_TIMING = 'timing';

//
// LOG ACTIONS
//
export const LOG_ACTIONS_LOAD_CHART = 'load_chart';
export const LOG_ACTIONS_RENDER_CHART = 'render_chart';

// explore
export const LOG_ACTIONS_MOUNT_EXPLORER = 'mount_explorer';
export const LOG_ACTIONS_CHANGE_EXPLORE_CONTROLS = 'change_explore_controls';
export const LOG_ACTIONS_RUN_QUERY = 'run_query';
export const LOG_ACTIONS_DATASOURCE_CHANGED = 'datasource_changed';
export const LOG_ACTIONS_CHART_DOWNLOAD_AS_IMAGE = 'chart_download_as_image';
export const LOG_ACTIONS_CHART_DOWNLOAD_AS_JSON = 'chart_download_as_json';
export const LOG_ACTIONS_CHART_DOWNLOAD_AS_CSV = 'chart_download_as_csv';
export const LOG_ACTIONS_CHART_DOWNLOAD_AS_CSV_PIVOTED =
  'chart_download_as_csv_pivoted';
export const LOG_ACTIONS_CHART_DOWNLOAD_AS_XLS = 'chart_download_as_xls';
export const LOG_ACTIONS_CHART_SAVE = 'chart_save';
export const LOG_ACTIONS_CHART_SAVE_AS = 'chart_save_as';

// dashboard
export const LOG_ACTIONS_MOUNT_DASHBOARD = 'mount_dashboard';
export const LOG_ACTIONS_HIDE_BROWSER_TAB = 'hide_browser_tab';
export const LOG_ACTIONS_PERIODIC_RENDER_DASHBOARD =
  'periodic_render_dashboard';
export const LOG_ACTIONS_FORCE_REFRESH_DASHBOARD = 'force_refresh_dashboard';
export const LOG_ACTIONS_TOGGLE_EDIT_DASHBOARD = 'toggle_edit_dashboard';
export const LOG_ACTIONS_SELECT_DASHBOARD_TAB = 'select_dashboard_tab';
export const LOG_ACTIONS_EXPLORE_DASHBOARD_CHART = 'explore_dashboard_chart';
export const LOG_ACTIONS_EXPORT_CSV_DASHBOARD_CHART =
  'export_csv_dashboard_chart';
export const LOG_ACTIONS_EXPORT_XLSX_DASHBOARD_CHART =
  'export_xlsx_dashboard_chart';
export const LOG_ACTIONS_EXPORT_PIVOTED_XLSX_DASHBOARD_CHART =
  'export_pivoted_xlsx_dashboard_chart';
export const LOG_ACTIONS_FORCE_REFRESH_CHART = 'force_refresh_chart';
export const LOG_ACTIONS_CHANGE_DASHBOARD_FILTER = 'change_dashboard_filter';
export const LOG_ACTIONS_GSHEETS_EXPORT = 'gsheets_export';
export const LOG_ACTIONS_SAVE_DASHBOARD = 'save_dashboard';
export const LOG_ACTIONS_CONFIRM_OVERWRITE_DASHBOARD_METADATA =
  'confirm_overwrite_dashboard_metadata';
export const LOG_ACTIONS_DASHBOARD_DOWNLOAD_AS_IMAGE =
  'dashboard_download_as_image';

// sqllab
export const LOG_ACTIONS_SQLLAB_FETCH_FAILED_QUERY =
  'sqllab_fetch_failed_query';
export const LOG_ACTIONS_SQLLAB_FETCH_QUERY_STARTED =
  'sqllab_fetch_query_started';
export const LOG_ACTIONS_SQLLAB_FETCH_QUERY_SUCCEEDED =
  'sqllab_fetch_query_succeeded';
export const LOG_ACTIONS_SQLLAB_SAVE_QUERY = 'sqllab_save_query';

export function logEvent(eventName, payload) {
  const { impressionId, dashboardInfo, slice, chart, ...restOfPayload } =
    payload;
  let dashboardId;
  let sliceId;
  let datasource;
  let duration;
  let errorDetails;
  let hasErr = false;

  if (dashboardInfo) {
    dashboardId = dashboardInfo.id;
  }
  if (slice) {
    sliceId = slice.slice_id;
    datasource = isDatasource(slice.datasource)
      ? `${slice.datasource.id}__${slice.datasource.type}`
      : slice.datasource;
  } else if (isDatasource(payload.datasource)) {
    datasource = `${payload.datasource.id}__${payload.datasource.type}`;
  }
  if (chart) {
    hasErr = chart.chartStatus === 'failed';
    errorDetails = chart.chartAlert;
  }
  const eventData = {
    impression_id: impressionId,
    dashboard_id: dashboardId,
    slice_id: sliceId,
    datasource,
    duration,
    has_err: hasErr,
    error_details: errorDetails,
    ...restOfPayload,
    referrer: document.referrer,
  };

  const ts = new Date().getTime();
  const { start, stop } = computeTime(eventName, ts);
  return { ...eventData, ts, start_offset: start, duration: stop - start };
}
