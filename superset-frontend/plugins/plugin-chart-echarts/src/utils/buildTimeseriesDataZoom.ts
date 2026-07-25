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
import type { DataZoomComponentOption } from 'echarts/components';
import type { SeriesOption } from 'echarts';
import { TIMESERIES_CONSTANTS } from '../constants';

const WHEEL = {
  zoomOnMouseWheel: false,
  moveOnMouseWheel: true,
} as const;

/**
 * Max length of observation series data = number of categories / time buckets on the base axis.
 */
export function getObservationSeriesMaxDataLength(
  series: SeriesOption[],
): number {
  let max = 0;
  series.forEach(s => {
    const n = Array.isArray(s.data) ? s.data.length : 0;
    if (n > max) max = n;
  });
  return max;
}

export type BuildTimeseriesDataZoomParams = {
  zoomable: boolean;
  /** True when the category axis is Y (horizontal bars). */
  isHorizontal: boolean;
  categoryCount: number;
  /** Max categories/buckets visible in the zoom window; omit or <=0 for full-axis zoom. */
  visibleCategories?: number | null;
  /** Index of the first visible category/bucket (0-based). Used with visibleCategories. */
  startOffset?: number | null;
};

/**
 * Builds dataZoom components for ECharts timeseries / bar charts with optional
 * integer window (visible categories) and start offset on the category axis.
 * Component order matches the classic timeseries chart: slider, inside Y, inside X.
 */
export function buildTimeseriesDataZoom(
  params: BuildTimeseriesDataZoomParams,
): DataZoomComponentOption[] {
  if (!params.zoomable) {
    return [];
  }

  const T = Math.max(0, params.categoryCount);
  const rawN = params.visibleCategories;
  const N =
    rawN != null && Number.isFinite(Number(rawN)) && Number(rawN) > 0
      ? Math.floor(Number(rawN))
      : null;
  const rawO = params.startOffset;
  const O =
    rawO != null && Number.isFinite(Number(rawO)) && Number(rawO) >= 0
      ? Math.floor(Number(rawO))
      : 0;

  let start = TIMESERIES_CONSTANTS.dataZoomStart;
  let end = TIMESERIES_CONSTANTS.dataZoomEnd;
  let maxSpan: number | undefined;
  let minSpan: number | undefined;

  if (T > 0 && N != null) {
    const windowWidth = Math.min(N, T);
    const spanPct = (windowWidth / T) * 100;
    maxSpan = spanPct;
    minSpan = spanPct;

    const maxOffset = Math.max(0, T - windowWidth);
    const offset = Math.min(O, maxOffset);
    start = (offset / T) * 100;
    end = ((offset + windowWidth) / T) * 100;
  }

  const spanProps =
    minSpan != null && maxSpan != null ? { minSpan, maxSpan } : {};

  const { isHorizontal } = params;

  const slider: DataZoomComponentOption = {
    type: 'slider',
    start,
    end,
    bottom: TIMESERIES_CONSTANTS.zoomBottom,
    ...spanProps,
    ...(isHorizontal ? { yAxisIndex: 0 } : { xAxisIndex: 0 }),
  };

  /** Category axis: X when vertical, Y when horizontal — only that inside zoom gets span. */
  const insideY: DataZoomComponentOption = {
    type: 'inside',
    yAxisIndex: 0,
    ...(isHorizontal ? spanProps : {}),
    ...WHEEL,
  };
  const insideX: DataZoomComponentOption = {
    type: 'inside',
    xAxisIndex: 0,
    ...(!isHorizontal ? spanProps : {}),
    ...WHEEL,
  };

  return [slider, insideY, insideX];
}
