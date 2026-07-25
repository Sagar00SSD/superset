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
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { ensureIsArray } from '@superset-ui/core';
import type { SeriesOption } from 'echarts';
import type { BarValueRangeColorRule } from '../Timeseries/types';

const MAX_RULES = 10;

/**
 * Value-range bar coloring applies when the chart is not stacked and there is at most
 * one metric (one bar series). Dimensions/group by on the x-axis are allowed — each
 * category is still one numeric value per series.
 * Disabled for multi-metric grouped bars (side-by-side metrics) or any stacked chart.
 */
export function isBarValueRangeColoringEligible(
  stack: unknown,
  metrics: unknown,
): boolean {
  if (stack) {
    return false;
  }
  const m = ensureIsArray(metrics);
  if (m.length > 1) {
    return false;
  }
  return true;
}

export function pickBarColorForValue(
  value: number,
  rules: BarValueRangeColorRule[],
): string | undefined {
  if (!rules?.length || Number.isNaN(value)) return undefined;
  const bounded = rules.slice(0, MAX_RULES);
  for (const rule of bounded) {
    if (!rule?.color) continue;
    const { min, max } = rule;
    const hasMin =
      min !== null && min !== undefined && !Number.isNaN(Number(min));
    const hasMax =
      max !== null && max !== undefined && !Number.isNaN(Number(max));
    const geMin = !hasMin || value >= Number(min);
    const leMax = !hasMax || value <= Number(max);
    if (geMin && leMax) return rule.color;
  }
  return undefined;
}

/**
 * Parse values from query results / records. Thousands separators (e.g. "122,000")
 * and thin spaces must be stripped or Number() is NaN and bars keep the series color.
 */
export function coerceNumericForBarValue(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const kSuffix = trimmed.match(/^([\d,.\s]+)\s*([kKmM])$/i);
    if (kSuffix) {
      let v = Number(
        kSuffix[1].replace(/,/g, '').replace(/[\s\u00a0\u202f]/g, ''),
      );
      if (!Number.isFinite(v)) return null;
      const suf = kSuffix[2].toLowerCase();
      if (suf === 'k') v *= 1e3;
      if (suf === 'm') v *= 1e6;
      return v;
    }
    const noSeparators = trimmed
      .replace(/,/g, '')
      .replace(/[\s\u00a0\u202f]/g, '');
    const n = Number(noSeparators);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(value as number);
  return Number.isFinite(n) ? n : null;
}

function extractNumericFromBarDatum(
  datum: unknown,
  isHorizontal: boolean,
): number | null {
  if (datum == null) return null;
  if (typeof datum === 'number' || typeof datum === 'string') {
    return coerceNumericForBarValue(datum);
  }
  if (Array.isArray(datum)) {
    const idx = isHorizontal ? 0 : 1;
    return coerceNumericForBarValue(datum[idx]);
  }
  if (typeof datum === 'object' && 'value' in (datum as object)) {
    const v = (datum as { value: unknown }).value;
    if (Array.isArray(v)) {
      const idx = isHorizontal ? 0 : 1;
      return coerceNumericForBarValue(v[idx]);
    }
    return coerceNumericForBarValue(v);
  }
  return null;
}

export type ApplyBarValueRangeColorsOptions = {
  /**
   * When set, every bar uses either a matching rule color or this fallback.
   * Series-level itemStyle.color is also set so the legend does not show a categorical color.
   */
  fallbackColor: string;
};

export function applyBarValueRangeColorsToSeries(
  series: SeriesOption,
  rules: BarValueRangeColorRule[],
  isHorizontal: boolean,
  options?: ApplyBarValueRangeColorsOptions,
): SeriesOption {
  if (series.type !== 'bar' || !series.data || !Array.isArray(series.data)) {
    return series;
  }
  const baseItemStyle = (series.itemStyle || {}) as Record<string, unknown>;
  const baseOpacity = baseItemStyle.opacity;
  const useFallback = options?.fallbackColor !== undefined;
  const fallbackColor = options?.fallbackColor;

  const mapPoint = (datum: unknown) => {
    const numeric = extractNumericFromBarDatum(datum, isHorizontal);
    if (numeric == null) return datum;

    const color = useFallback
      ? pickBarColorForValue(numeric, rules) ?? fallbackColor
      : pickBarColorForValue(numeric, rules);

    if (!color) return datum;

    if (Array.isArray(datum)) {
      return {
        value: datum,
        itemStyle: { color, opacity: baseOpacity },
      };
    }
    if (typeof datum === 'object' && datum !== null && 'value' in datum) {
      const d = datum as Record<string, unknown>;
      return {
        ...d,
        itemStyle: {
          ...((d.itemStyle as object) || {}),
          color,
          opacity:
            (d.itemStyle as { opacity?: number } | undefined)?.opacity ??
            baseOpacity,
        },
      };
    }
    return datum;
  };

  const nextData = (series.data as unknown[]).map(mapPoint);

  return {
    ...series,
    data: nextData,
    ...(useFallback && fallbackColor !== undefined
      ? {
          itemStyle: {
            ...baseItemStyle,
            color: fallbackColor,
            opacity: baseOpacity,
          },
        }
      : {}),
  } as SeriesOption;
}
