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
import { omit } from 'lodash';
import {
  ensureIsArray,
  isAdhocColumn,
  QueryFormData,
  BinaryQueryObjectFilterClause,
  buildQueryObject,
} from '@superset-ui/core';

const GROUPBY_CANDIDATE_KEYS = [
  'groupby',
  'x_axis',
  'dimension',
  'columns',
  'groupbyRows',
  'groupbyColumns',
] as const;

/**
 * Get the column name from a drill filter (string or adhoc column).
 */
export function getFilterColumnName(
  filter: BinaryQueryObjectFilterClause,
): string | undefined {
  if (!filter?.col) return undefined;
  if (typeof filter.col === 'string') return filter.col;
  const adhoc = filter.col as { columnName?: string; label?: string };
  return adhoc.columnName ?? adhoc.label;
}

/**
 * Infer which formData key holds the chart's groupby/dimension so we can
 * replace it when drilling (e.g. for "Drill Select By").
 * Optionally pass the filter column name to match the key that contains it.
 */
export function inferGroupbyFieldName(
  formData: QueryFormData,
  filterColumn?: string,
): string | undefined {
  for (const key of GROUPBY_CANDIDATE_KEYS) {
    const val = formData[key];
    if (val === undefined || val === null) continue;
    const arr = ensureIsArray(val);
    if (filterColumn) {
      if (arr.some((v: unknown) => String(v) === filterColumn)) return key;
    } else if (arr.length > 0 || (typeof val === 'string' && val.length > 0)) {
      return key;
    }
  }
  return undefined;
}

/**
 * Sanitize a string for use in a file name (remove/replace invalid chars).
 */
export function sanitizeFilenamePart(value: string): string {
  return value
    .replace(/[\s\\/:*?"<>|]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 100);
}

/**
 * Build download filename for drill-to-detail export: chart name + filter description.
 */
export function getDrillDownloadFilename(
  chartName: string,
  filters: BinaryQueryObjectFilterClause[],
): string {
  const chartPart = sanitizeFilenamePart(chartName || 'drill_detail');
  if (!filters?.length) {
    return `${chartPart}.xlsx`;
  }
  const filterParts = filters
    .map(f => {
      const col = isAdhocColumn(f.col)
        ? (f.col.label as string)
        : String(f.col);
      const val = f.formattedVal ?? f.val ?? '';
      return `${col} ${val}`;
    })
    .map(sanitizeFilenamePart)
    .filter(Boolean);
  const filterPart = filterParts.join('_');
  return `${chartPart}_${filterPart}.xlsx`;
}

/**
 * Build download filename for Drill Select By export: dataset name + filter + suffix.
 * Example: MyDataset_country_Country_3_Result.xlsx, MyDataset_country_Country_3_Raw.xlsx
 */
export function getDrillSelectByDownloadFilename(
  datasetName: string,
  filters: BinaryQueryObjectFilterClause[],
  suffix: 'Result' | 'Raw',
): string {
  const namePart = sanitizeFilenamePart(datasetName || 'dataset');
  if (!filters?.length) {
    return `${namePart}_${suffix}.xlsx`;
  }
  const filterParts = filters
    .map(f => {
      const col = getFilterColumnName(f) ?? '';
      const val = f.val != null ? String(f.val) : '';
      return `${col}_${val}`;
    })
    .map(part => sanitizeFilenamePart(part))
    .filter(Boolean);
  const filterPart = filterParts.join('_');
  return `${namePart}_${filterPart}_${suffix}.xlsx`;
}

export function getDrillPayload(
  queryFormData?: QueryFormData,
  drillFilters?: BinaryQueryObjectFilterClause[],
) {
  if (!queryFormData) {
    return undefined;
  }
  const queryObject = buildQueryObject(queryFormData);
  const extras = omit(queryObject.extras, 'having');
  const filters = [
    ...ensureIsArray(queryObject.filters),
    ...ensureIsArray(drillFilters).map(f => omit(f, 'formattedVal')),
  ];
  return {
    granularity: queryObject.granularity,
    time_range: queryObject.time_range,
    filters,
    extras,
  };
}
