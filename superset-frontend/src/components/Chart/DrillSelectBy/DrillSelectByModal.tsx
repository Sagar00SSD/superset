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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import {
  AdhocFilter,
  BaseFormData,
  BinaryQueryObjectFilterClause,
  Column,
  ContextMenuFilters,
  GenericDataType,
  QueryData,
  QueryFormData,
  QueryObjectFilterClause,
  css,
  ensureIsArray,
  FAST_DEBOUNCE,
  logging,
  t,
  useTheme,
} from '@superset-ui/core';
import { debounce } from 'lodash';
import rison from 'rison';
import * as XLSX from 'xlsx';
import Modal from 'src/components/Modal';
import Loading from 'src/components/Loading';
import Button from 'src/components/Button';
import { Input } from 'src/components/Input';
import Icons from 'src/components/Icons';
import { Menu } from 'src/components/Menu';
import { AntdDropdown as Dropdown } from 'src/components/index';
import Tabs from 'src/components/Tabs';
import Table, { TableSize } from 'src/components/Table';
import { EmptyStateMedium } from 'src/components/EmptyState';
import BooleanCell from 'src/components/Table/cell-renderers/BooleanCell';
import NullCell from 'src/components/Table/cell-renderers/NullCell';
import TimeCell from 'src/components/Table/cell-renderers/TimeCell';
import { useToasts } from 'src/components/MessageToasts/withToasts';
import {
  cachedSupersetGet,
  supersetGetCache,
} from 'src/utils/cachedSupersetGet';
import { useVerboseMap } from 'src/hooks/apiResources/datasets';
import { simpleFilterToAdhoc } from 'src/utils/simpleFilterToAdhoc';
import {
  getQuerySettings,
  buildV1ChartDataPayload,
} from 'src/explore/exploreUtils';
import {
  getDrillPayload,
  getDrillSelectByDownloadFilename,
  getFilterColumnName,
  inferGroupbyFieldName,
} from '../DrillDetail/utils';
import { Dataset } from '../types';
import DrillByChart from '../DrillBy/DrillByChart';
import {
  getChartDataRequest,
  getDatasourceSamples,
  handleChartDataResponse,
} from '../chartAction';

function formatTemporalForExcel(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime())
      ? String(value)
      : d.toISOString().replace('T', ' ').slice(0, 19);
  }
  if (value instanceof Date) {
    return value.toISOString().replace('T', ' ').slice(0, 19);
  }
  return String(value);
}

function escapeExcelFormulaLike(value: unknown): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && !Number.isNaN(value)) return value;
  const s = String(value);
  const c = s.charAt(0);
  if (c === '=' || c === '+' || c === '-' || c === '@' || c === '\t') {
    return `\t${s}`;
  }
  return s;
}

const FETCH_CONCURRENCY = 20;

async function fetchAllPages(
  pageNumbers: number[],
  fetcher: (page: number) => Promise<{ data?: unknown[] }>,
): Promise<Record<string, unknown>[]> {
  if (pageNumbers.length === 0) return [];
  const orderedResults: Record<string, unknown>[][] = new Array(
    pageNumbers.length,
  );
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (nextIndex < pageNumbers.length) {
      const idx = nextIndex;
      nextIndex += 1;
      // eslint-disable-next-line no-await-in-loop
      const r = await fetcher(pageNumbers[idx]);
      orderedResults[idx] = (r.data ?? []) as Record<string, unknown>[];
    }
  };
  const workerCount = Math.min(FETCH_CONCURRENCY, pageNumbers.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return orderedResults.flat();
}

const queryString = rison.encode({
  columns: [
    'table_name',
    'owners.first_name',
    'owners.last_name',
    'created_by.first_name',
    'created_by.last_name',
    'created_on_humanized',
    'changed_by.first_name',
    'changed_by.last_name',
    'changed_on_humanized',
    'columns.column_name',
    'columns.verbose_name',
    'columns.groupby',
    'columns.type_generic',
    'columns.extra',
    'verbose_map',
  ],
});

type ColumnWithDrillExtra = Column & {
  extra?: string;
  show_in_drill_select_by?: boolean;
};

function getShowInDrillSelectBy(col: ColumnWithDrillExtra): boolean {
  if (col.show_in_drill_select_by === false) return false;
  if (col.show_in_drill_select_by === true) return true;
  try {
    const extra = col.extra ? JSON.parse(col.extra) : {};
    return extra.show_in_drill_select_by !== false;
  } catch {
    return true;
  }
}

export interface DrillSelectByModalProps {
  chartId: number;
  formData: QueryFormData & BaseFormData;
  initialFilters: BinaryQueryObjectFilterClause[];
  groupbyFieldName?: string;
  showModal: boolean;
  onHideModal: () => void;
  canDownload: boolean;
}

export default function DrillSelectByModal({
  chartId, // eslint-disable-line @typescript-eslint/no-unused-vars
  formData,
  initialFilters,
  groupbyFieldName,
  showModal,
  onHideModal,
  canDownload, // eslint-disable-line @typescript-eslint/no-unused-vars
}: DrillSelectByModalProps) {
  const theme = useTheme();
  const { addDangerToast } = useToasts();
  const [dataset, setDataset] = useState<Dataset | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [selectedColumn, setSelectedColumn] = useState<Column | null>(null);
  const [chartDataResult, setChartDataResult] = useState<QueryData[]>();
  const [chartDataLoading, setChartDataLoading] = useState(false);
  // Current drill path (can grow when user right-clicks on the modal chart)
  const [currentPathFilters, setCurrentPathFilters] = useState<
    BinaryQueryObjectFilterClause[]
  >([]);
  // Inner context menu (right-click on chart inside modal)
  const [innerMenuVisible, setInnerMenuVisible] = useState(false);
  const [innerMenuPosition, setInnerMenuPosition] = useState({
    x: 0,
    y: 0,
  });
  const [innerMenuFilters, setInnerMenuFilters] =
    useState<ContextMenuFilters | null>(null);
  // Tab: Chart | Result | Raw Data
  const [activeTab, setActiveTab] = useState<'chart' | 'result' | 'raw_data'>(
    'chart',
  );
  // Raw Data tab: filtered dataset rows
  const [rawDataResult, setRawDataResult] = useState<{
    data: Record<string, unknown>[];
    colnames: string[];
    coltypes: number[];
    total_count: number;
  } | null>(null);
  const [rawDataLoading, setRawDataLoading] = useState(false);
  const [rawDataError, setRawDataError] = useState('');
  const [rawDataSearchInput, setRawDataSearchInput] = useState('');
  const [rawDataPage, setRawDataPage] = useState(1);
  const [rawDataAllLoaded, setRawDataAllLoaded] = useState(false);
  const [resultSearchInput, setResultSearchInput] = useState('');
  const [resultDownloading, setResultDownloading] = useState(false);
  const [rawDataDownloading, setRawDataDownloading] = useState(false);
  const drillModalSessionRef = useRef(0);
  const chartDataRequestAllowedRef = useRef(false);
  const lastChartDataRequestRef = useRef<{
    sessionId: number;
    key: string;
  } | null>(null);
  // Raw Data tab: avoid re-fetch loops when parent passes a new `formData` object reference each
  // render while the serialized query payload is unchanged.
  const formDataContentKey = useMemo(
    () => JSON.stringify(formData),
    [formData],
  );
  const initialFiltersKey = useMemo(
    () => JSON.stringify(initialFilters),
    [initialFilters],
  );
  const verboseMap = useVerboseMap(dataset);
  // Inverse map: label/alias -> column_name so backend receives physical column names
  const labelToColumnName = useMemo(() => {
    const m: Record<string, string> = {};
    // 1) From dataset.verbose_map (API): label -> column_name (e.g. "Program Category" -> "p_vertical_name")
    const apiVerbose = dataset?.verbose_map;
    if (apiVerbose && typeof apiVerbose === 'object') {
      Object.entries(apiVerbose).forEach(([colName, label]) => {
        if (label && String(label).trim()) {
          const key = String(label).toLowerCase().trim();
          if (key !== colName.toLowerCase()) m[key] = colName;
        }
      });
    }
    // 2) From useVerboseMap (dataset.columns): verbose_name -> column_name
    Object.entries(verboseMap).forEach(([colName, label]) => {
      if (label && String(label).trim()) {
        const key = String(label).toLowerCase().trim();
        if (!m[key]) m[key] = colName;
      }
    });
    // 3) Identity: physical column_name -> column_name (so dimension list with physical names resolves)
    const columnNames =
      dataset?.columns?.map((c: Column) => c.column_name) ??
      ensureIsArray(formData?.all_columns);
    columnNames.forEach((colName: string) => {
      if (colName && typeof colName === 'string') {
        const key = String(colName).toLowerCase().trim();
        if (key && !m[key]) m[key] = colName;
      }
    });
    // 4) Humanized column_name -> column_name (e.g. "center state" -> "center_state")
    columnNames.forEach((colName: string) => {
      if (colName && typeof colName === 'string') {
        const humanized = colName.replace(/_/g, ' ').toLowerCase().trim();
        if (humanized && !m[humanized]) m[humanized] = colName;
      }
    });
    return m;
  }, [
    verboseMap,
    dataset?.columns,
    dataset?.verbose_map,
    formData?.all_columns,
  ]);

  // Sync path from props when modal opens; reset selection; load dataset
  useEffect(
    () => {
      if (!showModal) return undefined;
      drillModalSessionRef.current += 1;
      chartDataRequestAllowedRef.current = false;
      const allowTimer = setTimeout(() => {
        chartDataRequestAllowedRef.current = true;
      }, 0);
      setCurrentPathFilters(initialFilters);
      setSelectedColumn(null);
      setSearchInput('');
      const datasetId = Number(formData.datasource.split('__')[0]);
      setLoading(true);
      setDataset(undefined);
      cachedSupersetGet({
        endpoint: `/api/v1/dataset/${datasetId}?q=${queryString}`,
      })
        .then(({ json }) => {
          setDataset(json?.result);
        })
        .catch(err => {
          logging.error(err);
          supersetGetCache.delete(`/api/v1/dataset/${datasetId}`);
          addDangerToast(t('Failed to load dimensions for Drill Select By'));
        })
        .finally(() => {
          setLoading(false);
        });
      return () => clearTimeout(allowTimer);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialFiltersKey tracks filter content; parent may pass a new array reference each render.
    [showModal, initialFiltersKey, formData.datasource, addDangerToast],
  );

  const effectiveGroupbyFieldName = useMemo(
    () =>
      groupbyFieldName ??
      inferGroupbyFieldName(
        formData,
        getFilterColumnName(currentPathFilters[0]),
      ) ??
      inferGroupbyFieldName(formData),
    [formData, groupbyFieldName, currentPathFilters],
  );

  // Column names used in the current drill path — exclude from dimension list
  const filterColumnNamesLower = useMemo(() => {
    const names = currentPathFilters
      .map(f => getFilterColumnName(f))
      .filter((name): name is string => Boolean(name));
    return new Set(names.map(n => n.toLowerCase()));
  }, [currentPathFilters]);

  const isColumnExcludedByDrillFilter = useCallback(
    (col: Column) => {
      const colName = (col.column_name ?? '').toString().toLowerCase();
      const verbose = (col.verbose_name ?? '').toString().toLowerCase();
      return (
        filterColumnNamesLower.has(colName) ||
        (verbose !== '' && filterColumnNamesLower.has(verbose))
      );
    },
    [filterColumnNamesLower],
  );

  const availableColumns = useMemo(() => {
    if (!dataset?.columns || !effectiveGroupbyFieldName) return [];
    // Only exclude dimensions that already appear in the drill path as *filters* (user picked a
    // value). Do not hide the chart's primary x_axis / groupby / dimension — after drilling on
    // another attribute (e.g. financial_year), users must still be able to select funder_name, and
    // pie charts use `dimension` (not x_axis) so excluding "current groupby" hid the slice metric
    // even at "No Filter".
    return ensureIsArray(dataset.columns)
      .filter((col: Column) => col.groupby)
      .filter((col: Column) =>
        getShowInDrillSelectBy(col as ColumnWithDrillExtra),
      )
      .filter((col: Column) => !isColumnExcludedByDrillFilter(col));
  }, [
    dataset?.columns,
    effectiveGroupbyFieldName,
    isColumnExcludedByDrillFilter,
  ]);

  // Human-readable filter labels for the "Filtered by" path display
  const filterPathItems = useMemo(() => {
    if (!currentPathFilters.length || !dataset?.columns) return [];
    const columns = ensureIsArray(dataset.columns);
    return currentPathFilters
      .map(f => {
        const colKey = getFilterColumnName(f);
        if (!colKey || f.val === undefined) return null;
        const col = columns.find(
          (c: Column) =>
            String(c.column_name).toLowerCase() === colKey.toLowerCase() ||
            (c.verbose_name &&
              String(c.verbose_name).toLowerCase() === colKey.toLowerCase()),
        );
        const label = col
          ? (col.verbose_name || col.column_name)?.toString() ?? colKey
          : colKey;
        const val = Array.isArray(f.val) ? f.val.join(', ') : String(f.val);
        return { label, val };
      })
      .filter((x): x is { label: string; val: string } => x !== null);
  }, [currentPathFilters, dataset?.columns]);

  // Native (dashboard) filters from formData for display and to ensure Chart/Result obey them
  const nativeFilterItems = useMemo(() => {
    const extra = formData.extra_form_data || {};
    const columns = dataset ? ensureIsArray(dataset.columns) : [];
    const resolveLabel = (colKey: string) => {
      if (!colKey) return colKey;
      const col = columns.find(
        (c: Column) =>
          String(c.column_name).toLowerCase() === colKey.toLowerCase() ||
          (c.verbose_name &&
            String(c.verbose_name).toLowerCase() === colKey.toLowerCase()),
      );
      return col
        ? (col.verbose_name || col.column_name)?.toString() ?? colKey
        : colKey;
    };
    const items: { label: string; val: string }[] = [];
    const addItem = (colKey: string | undefined, val: unknown) => {
      if (colKey && val !== undefined) {
        items.push({
          label: resolveLabel(colKey),
          val: Array.isArray(val) ? val.join(', ') : String(val),
        });
      }
    };
    (extra.filters || []).forEach(
      (f: QueryObjectFilterClause | BinaryQueryObjectFilterClause) => {
        const b = f as BinaryQueryObjectFilterClause;
        addItem(getFilterColumnName(b), b.val);
      },
    );
    (extra.adhoc_filters || []).forEach(
      (f: {
        subject?: string;
        comparator?: unknown;
        sqlExpression?: string;
      }) => {
        const colKey = f.subject;
        const val =
          f.comparator !== undefined
            ? Array.isArray(f.comparator)
              ? f.comparator.join(', ')
              : String(f.comparator)
            : f.sqlExpression;
        addItem(colKey, val);
      },
    );
    return items;
  }, [formData.extra_form_data, dataset]);

  const handleSearch = useMemo(
    () => debounce((value: string) => setSearchInput(value), FAST_DEBOUNCE),
    [],
  );

  const filteredColumns = useMemo(
    () =>
      availableColumns.filter((col: Column) =>
        (col.verbose_name || col.column_name)
          .toLowerCase()
          .includes(searchInput.toLowerCase()),
      ),
    [availableColumns, searchInput],
  );

  const handleSelectColumn = useCallback(
    (col: Column) => {
      if (selectedColumn?.column_name === col.column_name) return;
      setSelectedColumn(col);
      setChartDataResult(undefined);
    },
    [selectedColumn?.column_name],
  );

  // Right-click on chart inside modal: show "Drill Select By" and append filters to path
  const handleModalChartContextMenu = useCallback(
    (clientX: number, clientY: number, filters: ContextMenuFilters) => {
      const drillFilters = filters?.drillToDetail ?? [];
      if (drillFilters.length === 0) return;
      setInnerMenuPosition({ x: clientX, y: clientY });
      setInnerMenuFilters(filters);
      setInnerMenuVisible(true);
    },
    [],
  );

  const handleInnerDrillSelectBy = useCallback(
    (selectedFilters?: BinaryQueryObjectFilterClause[]) => {
      const newFilters =
        selectedFilters ?? innerMenuFilters?.drillToDetail ?? [];
      if (newFilters.length > 0) {
        setCurrentPathFilters(prev => [...prev, ...newFilters]);
        setSelectedColumn(null);
        setSearchInput('');
        setChartDataResult(undefined);
      }
      setInnerMenuVisible(false);
      setInnerMenuFilters(null);
    },
    [innerMenuFilters],
  );

  // Click on path: index 0 = "No Filter" (go to level 0), index >= 1 = go to that filter level
  const handleFilterPathClick = useCallback((index: number) => {
    if (index === 0) {
      setCurrentPathFilters([]);
      setActiveTab('chart');
    } else {
      setCurrentPathFilters(prev => prev.slice(0, index));
    }
    setSelectedColumn(null);
    setSearchInput('');
    setChartDataResult(undefined);
  }, []);

  // Resolve filter column (alias/label) to dataset's physical column_name so the backend can apply filters
  // (backend expects column_name; chart may send verbose_name/label when dataset uses aliases)
  const resolveFilterColumnName = useCallback(
    (filterCol: string | undefined): string | undefined => {
      if (!filterCol) return filterCol ?? undefined;
      const filterLower = filterCol.toLowerCase().trim();
      // 1) From useVerboseMap inverse (label -> column_name); always use when we have dataset columns
      const resolvedFromLabel = labelToColumnName[filterLower];
      if (resolvedFromLabel) return resolvedFromLabel;
      // 2) Exact match on column_name (e.g. filter already uses physical name)
      if (dataset?.columns) {
        const match = ensureIsArray(dataset.columns).find(
          (c: Column) =>
            c.column_name &&
            String(c.column_name).toLowerCase() === filterLower,
        );
        if (match) return String(match.column_name);
      }
      // 3) dataset.verbose_map from API (column_name -> label)
      const apiVerboseMap = dataset?.verbose_map;
      if (apiVerboseMap && typeof apiVerboseMap === 'object') {
        const entry = Object.entries(apiVerboseMap).find(
          ([, label]) => label && String(label).toLowerCase() === filterLower,
        );
        if (entry) return entry[0];
      }
      return filterCol;
    },
    [dataset?.columns, dataset?.verbose_map, labelToColumnName],
  );

  // Dimension list for positional fallback when resolving path filter columns.
  // When the path has filters (e.g. from right-click on the modal chart), use the
  // path's filter columns so we don't overwrite them with the original chart's
  // dimensions (which would break multi-level drill when starting from "No Filter").
  const dimensionListForFallback = useMemo(
    () =>
      currentPathFilters.length > 0
        ? currentPathFilters.map(f => getFilterColumnName(f) ?? '')
        : ensureIsArray(formData?.[effectiveGroupbyFieldName ?? 'groupby']),
    [currentPathFilters, formData, effectiveGroupbyFieldName],
  );
  // Resolve dimension list to physical names (handles aliases or physical names)
  const physicalDimensionList = useMemo(
    () =>
      dimensionListForFallback.map((d: string) => {
        if (!d || typeof d !== 'string') return d;
        return (
          labelToColumnName[String(d).toLowerCase().trim()] ??
          resolveFilterColumnName(d) ??
          d
        );
      }),
    [dimensionListForFallback, labelToColumnName, resolveFilterColumnName],
  );
  const usePositionalFallbackForPath =
    dimensionListForFallback.length === currentPathFilters.length;
  const resolvedPathFiltersForPayload = useMemo(
    () =>
      currentPathFilters.map((f, index) => {
        const col = getFilterColumnName(f);
        let resolvedCol = resolveFilterColumnName(col ?? undefined);
        if (
          usePositionalFallbackForPath &&
          physicalDimensionList[index] != null
        ) {
          resolvedCol = physicalDimensionList[index];
        }
        return {
          col: resolvedCol ?? col,
          op: f.op,
          val: f.val,
        } as BinaryQueryObjectFilterClause;
      }),
    [
      currentPathFilters,
      resolveFilterColumnName,
      usePositionalFallbackForPath,
      physicalDimensionList,
    ],
  );
  const currentPathFiltersKey = useMemo(
    () => JSON.stringify(currentPathFilters),
    [currentPathFilters],
  );

  const allResolvedFilters = useMemo(() => {
    // 1) Drill filters from the current path
    const drillAdhocFilters = resolvedPathFiltersForPayload.map(f =>
      simpleFilterToAdhoc(f),
    );

    // 2) Existing filters (adhoc and native/extra)
    const existingExtra = formData.extra_form_data || {};
    const existingFilters = existingExtra.filters || [];
    const existingAdhoc =
      existingExtra.adhoc_filters || formData.adhoc_filters || [];

    const existingFiltersResolved = ensureIsArray(existingFilters)
      .map(f => {
        const casted = f as BinaryQueryObjectFilterClause;
        const col = getFilterColumnName(casted);
        const resolvedCol = resolveFilterColumnName(col);
        return {
          ...casted,
          col: (resolvedCol ?? col) as string,
        } as QueryObjectFilterClause;
      })
      .filter(f => !!f.col)
      .map(f => simpleFilterToAdhoc(f));

    const existingAdhocResolved: AdhocFilter[] = ensureIsArray(
      existingAdhoc,
    ).map((f: AdhocFilter) => {
      if ('subject' in f && f.subject != null) {
        const resolved = resolveFilterColumnName(String(f.subject));
        return { ...f, subject: resolved ?? f.subject } as AdhocFilter;
      }
      return f;
    });

    return [
      ...existingAdhocResolved,
      ...existingFiltersResolved,
      ...drillAdhocFilters,
    ];
  }, [formData, resolvedPathFiltersForPayload, resolveFilterColumnName]);

  const drilledFormData = useMemo(() => {
    if (!selectedColumn || !effectiveGroupbyFieldName) return null;
    const hasXAxis =
      formData.x_axis !== undefined &&
      formData.x_axis !== null &&
      formData.x_axis !== '';

    // Directly convert path filters here as an explicit safety guarantee.
    // allResolvedFilters already includes these via resolvedPathFiltersForPayload,
    // but computing them again ensures they are never silently dropped by a stale
    // intermediate memo in the allResolvedFilters chain.
    const directPathAdhocFilters = currentPathFilters.map(f => {
      const col = getFilterColumnName(f);
      const resolvedCol =
        resolveFilterColumnName(col ?? undefined) ?? col ?? '';
      return simpleFilterToAdhoc({
        col: resolvedCol,
        op: f.op,
        val: f.val,
      } as BinaryQueryObjectFilterClause);
    });

    const existingExtra = formData.extra_form_data || {};
    const updatedFormData: QueryFormData & BaseFormData = {
      ...formData,
      ...(hasXAxis
        ? { x_axis: selectedColumn.column_name }
        : {
            [effectiveGroupbyFieldName]: Array.isArray(
              formData[effectiveGroupbyFieldName],
            )
              ? [selectedColumn.column_name]
              : selectedColumn.column_name,
          }),
      adhoc_filters: [...allResolvedFilters, ...directPathAdhocFilters],
      extra_form_data: {
        ...existingExtra,
        adhoc_filters: [],
        filters: [],
      },
      force: true,
    };
    updatedFormData.slice_id = 0;
    delete updatedFormData.slice_name;
    delete updatedFormData.dashboards;
    return updatedFormData;
  }, [
    formData,
    effectiveGroupbyFieldName,
    selectedColumn,
    allResolvedFilters,
    currentPathFilters,
    resolveFilterColumnName,
  ]);

  useEffect(() => {
    if (!drilledFormData) return;
    if (currentPathFilters.length > 0 && !dataset) return;
    if (!chartDataRequestAllowedRef.current) return;
    // Include x_axis in the key so that charts where hasXAxis=true (e.g. stacked bar)
    // correctly invalidate the cache when the selected dimension changes.
    // Without this, when effectiveGroupbyFieldName='columns' (series field) but the
    // code replaces x_axis, drilledFormData[effectiveGroupbyFieldName] never changes
    // between selections, causing the dedup guard to block every request after the first.
    const requestKey = JSON.stringify({
      adhoc: drilledFormData.adhoc_filters,
      extraAdhoc: drilledFormData.extra_form_data?.adhoc_filters,
      groupby:
        effectiveGroupbyFieldName != null
          ? drilledFormData[effectiveGroupbyFieldName]
          : undefined,
      x_axis: drilledFormData.x_axis,
    });
    const sessionId = drillModalSessionRef.current;
    if (
      lastChartDataRequestRef.current?.sessionId === sessionId &&
      lastChartDataRequestRef.current?.key === requestKey
    )
      return;
    lastChartDataRequestRef.current = { sessionId, key: requestKey };
    const [useLegacyApi] = getQuerySettings(drilledFormData);
    setChartDataLoading(true);
    // Force extra_form_data.adhoc_filters and .filters to [] at request time so the
    // payload is correct even if something (e.g. dashboard context) repopulates them.
    // DEBUG: log the filter state at request time
    // eslint-disable-next-line no-console
    console.log(
      '[DSB DEBUG] currentPathFilters:',
      JSON.stringify(currentPathFilters),
    );
    // eslint-disable-next-line no-console
    console.log(
      '[DSB DEBUG] drilledFormData.adhoc_filters:',
      JSON.stringify(drilledFormData.adhoc_filters),
    );
    const formDataForRequest = {
      ...drilledFormData,
      extra_form_data: {
        ...drilledFormData.extra_form_data,
        adhoc_filters: [],
        filters: [],
      },
    };
    // eslint-disable-next-line no-console
    console.log(
      '[DSB DEBUG] query payload filters:',
      JSON.stringify(
        buildV1ChartDataPayload({
          formData: formDataForRequest,
          force: true,
          resultFormat: 'json',
          resultType: 'full',
          setDataMask: undefined,
          ownState: undefined,
        })?.queries?.[0]?.filters,
      ),
    );
    getChartDataRequest({ formData: formDataForRequest, force: true })
      .then(({ response, json }) =>
        handleChartDataResponse(response, json, useLegacyApi),
      )
      .then(setChartDataResult)
      .catch(() => addDangerToast(t('Failed to load chart data.')))
      .finally(() => setChartDataLoading(false));
  }, [
    addDangerToast,
    drilledFormData,
    currentPathFilters.length,
    dataset,
    effectiveGroupbyFieldName,
  ]);

  const [datasourceId, datasourceType] = useMemo(
    () => formData.datasource.split('__'),
    [formData.datasource],
  );
  const RAW_DATA_PAGE_SIZE = 50;
  // Larger page size for Load All / Download to minimise API round-trips.
  // Server SAMPLES_ROW_LIMIT is set to 5000; using the max gives ~34 pages
  // for 166 k rows instead of 3 338 pages at size 50.
  const BULK_FETCH_PAGE_SIZE = 5000;
  // Stable key for the samples request: parent often passes a new `formData` reference each render.
  const rawDataRequestSignature = useMemo(
    () => {
      // Create a version of formData that has all filters (native + drill) consolidated
      // in adhoc_filters, so getDrillPayload (which uses buildQueryObject) picks them up.
      const preparedFormData = {
        ...formData,
        adhoc_filters: allResolvedFilters,
        extra_form_data: {
          ...(formData.extra_form_data || {}),
          adhoc_filters: [],
          filters: [],
        },
      };
      const payload = getDrillPayload(preparedFormData);
      return JSON.stringify({
        payload,
        datasource: formData.datasource,
        page: rawDataPage,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- formDataContentKey / allResolvedFilters substitute for unstable object identities.
    [formDataContentKey, allResolvedFilters, rawDataPage],
  );

  // Fetch raw data when Raw Data tab is active (one page unless all loaded)
  useEffect(
    () => {
      if (activeTab !== 'raw_data' || !dataset || rawDataAllLoaded) {
        return;
      }
      const preparedFormData = {
        ...formData,
        adhoc_filters: allResolvedFilters,
        extra_form_data: {
          ...(formData.extra_form_data || {}),
          adhoc_filters: [],
          filters: [],
        },
      };
      const payload = getDrillPayload(preparedFormData);
      setRawDataLoading(true);
      setRawDataError('');
      getDatasourceSamples(
        datasourceType,
        Number(datasourceId),
        true,
        payload ?? {},
        RAW_DATA_PAGE_SIZE,
        rawDataPage,
      )
        .then(
          (response: {
            data?: unknown[];
            colnames?: string[];
            coltypes?: number[];
            total_count?: number;
          }) => {
            setRawDataResult({
              data: (response.data ?? []) as Record<string, unknown>[],
              colnames: ensureIsArray(response.colnames),
              coltypes: ensureIsArray(response.coltypes),
              total_count: response.total_count ?? 0,
            });
          },
        )
        .catch(err => {
          setRawDataResult(null);
          setRawDataError(err?.message ?? t('Failed to load raw data'));
        })
        .finally(() => setRawDataLoading(false));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rawDataRequestSignature captures drill payload + page; formData identity is unstable upstream.
    [activeTab, dataset, rawDataAllLoaded, rawDataRequestSignature],
  );

  // Clear raw data and search when path changes so next open of Raw Data tab refetches
  useEffect(() => {
    setRawDataResult(null);
    setRawDataSearchInput('');
    setRawDataPage(1);
    setRawDataAllLoaded(false);
  }, [currentPathFiltersKey]);

  const rawDataTotalPages =
    rawDataResult?.total_count != null && rawDataResult.total_count > 0
      ? Math.ceil(rawDataResult.total_count / RAW_DATA_PAGE_SIZE)
      : 0;

  const handleLoadAllRawData = useCallback(() => {
    if (
      !rawDataResult ||
      rawDataResult.total_count <= rawDataResult.data.length
    ) {
      return;
    }
    const preparedFormData = {
      ...formData,
      adhoc_filters: allResolvedFilters,
      extra_form_data: {
        ...(formData.extra_form_data || {}),
        adhoc_filters: [],
        filters: [],
      },
    };
    const payload = getDrillPayload(preparedFormData);
    setRawDataLoading(true);
    // Re-fetch all data with a larger page size to minimise round-trips.
    // e.g. 166 897 rows → ~84 bulk pages instead of 3 338 display pages.
    const bulkTotalPages = Math.ceil(
      rawDataResult.total_count / BULK_FETCH_PAGE_SIZE,
    );
    const allBulkPages = Array.from(
      { length: bulkTotalPages },
      (_, i) => i + 1,
    );
    fetchAllPages(allBulkPages, page =>
      getDatasourceSamples(
        datasourceType,
        Number(datasourceId),
        false,
        payload ?? {},
        BULK_FETCH_PAGE_SIZE,
        page,
      ),
    )
      .then(allFetched => {
        setRawDataResult(prev =>
          prev
            ? {
                ...prev,
                data: allFetched,
              }
            : null,
        );
        setRawDataAllLoaded(true);
      })
      .catch(err => {
        addDangerToast(err?.message ?? t('Failed to load all raw data'));
      })
      .finally(() => setRawDataLoading(false));
  }, [
    rawDataResult,
    formData,
    allResolvedFilters,
    datasourceType,
    datasourceId,
    addDangerToast,
  ]);

  // Client-side search: filter loaded raw data by search term across all columns
  const filteredRawData = useMemo(() => {
    if (!rawDataResult?.data?.length) return [];
    const term = rawDataSearchInput.trim().toLowerCase();
    if (!term) return rawDataResult.data;
    return rawDataResult.data.filter(row =>
      rawDataResult.colnames.some(col => {
        const val = row[col];
        if (val === null || val === undefined) return false;
        return String(val).toLowerCase().includes(term);
      }),
    );
  }, [rawDataResult, rawDataSearchInput]);

  // Map raw data colnames to display names (dataset verbose_name) for column headers
  const rawDataColumnDisplayNames = useMemo(() => {
    if (!rawDataResult?.colnames?.length || !dataset?.columns) return {};
    const columns = ensureIsArray(dataset.columns);
    const map: Record<string, string> = {};
    rawDataResult.colnames.forEach((colname: string) => {
      const match = columns.find(
        (c: Column) =>
          (c.column_name &&
            String(c.column_name).toLowerCase() ===
              String(colname).toLowerCase()) ||
          (c.verbose_name &&
            String(c.verbose_name).toLowerCase() ===
              String(colname).toLowerCase()),
      );
      map[colname] = match
        ? (match.verbose_name || match.column_name)?.toString() ?? colname
        : colname;
    });
    return map;
  }, [rawDataResult, dataset?.columns]);

  const rawDataTableColumns = useMemo(() => {
    if (!rawDataResult) return [];
    return rawDataResult.colnames.map((column: string, index: number) => ({
      key: column,
      dataIndex: column,
      title: rawDataColumnDisplayNames[column] ?? column,
      render: (value: unknown) => {
        if (value === true || value === false) {
          return <BooleanCell value={value} />;
        }
        if (value === null || value === undefined) {
          return <NullCell />;
        }
        if (
          rawDataResult.coltypes[index] === GenericDataType.Temporal &&
          (typeof value === 'number' || value instanceof Date)
        ) {
          return <TimeCell value={value} />;
        }
        return String(value);
      },
      width: 150,
    }));
  }, [rawDataResult, rawDataColumnDisplayNames]);

  // Map chart result colnames to display names (dataset verbose_name) for Result tab headers
  const resultColumnDisplayNames = useMemo(() => {
    const firstResult = chartDataResult?.[0];
    if (!firstResult?.colnames?.length || !dataset?.columns) {
      return {};
    }
    const columns = ensureIsArray(dataset.columns);
    const map: Record<string, string> = {};
    firstResult.colnames.forEach((colname: string) => {
      const match = columns.find(
        (c: Column) =>
          (c.column_name &&
            String(c.column_name).toLowerCase() ===
              String(colname).toLowerCase()) ||
          (c.verbose_name &&
            String(c.verbose_name).toLowerCase() ===
              String(colname).toLowerCase()),
      );
      map[colname] = match
        ? (match.verbose_name || match.column_name)?.toString() ?? colname
        : colname;
    });
    return map;
  }, [chartDataResult, dataset?.columns]);

  const resultTableColumns = useMemo(() => {
    const firstResult = chartDataResult?.[0];
    if (!firstResult?.colnames?.length) return [];
    const colnames = firstResult.colnames ?? [];
    const coltypes = firstResult.coltypes ?? [];
    return colnames.map((colname: string, index: number) => ({
      key: colname,
      dataIndex: colname,
      title: resultColumnDisplayNames[colname] ?? colname,
      render: (value: unknown) => {
        if (value === true || value === false) {
          return <BooleanCell value={value} />;
        }
        if (value === null || value === undefined) {
          return <NullCell />;
        }
        if (
          coltypes[index] === GenericDataType.Temporal &&
          (typeof value === 'number' || value instanceof Date)
        ) {
          return <TimeCell value={value} />;
        }
        return String(value);
      },
      width: 150,
    }));
  }, [chartDataResult, resultColumnDisplayNames]);

  const resultData = useMemo(
    () => (chartDataResult?.[0]?.data ?? []) as Record<string, unknown>[],
    [chartDataResult],
  );
  const resultColnames = useMemo(
    () => chartDataResult?.[0]?.colnames ?? [],
    [chartDataResult],
  );
  const filteredResultData = useMemo(() => {
    if (!resultData.length) return [];
    const term = resultSearchInput.trim().toLowerCase();
    if (!term) return resultData;
    return resultData.filter((row: Record<string, unknown>) =>
      resultColnames.some((col: string) => {
        const val = row[col];
        if (val === null || val === undefined) return false;
        return String(val).toLowerCase().includes(term);
      }),
    );
  }, [resultData, resultColnames, resultSearchInput]);

  const datasetName = dataset?.table_name ?? 'dataset';

  const handleDownloadResult = useCallback(() => {
    const firstResult = chartDataResult?.[0];
    const colnames = firstResult?.colnames ?? [];
    if (!firstResult?.data?.length || !colnames.length) return;
    setResultDownloading(true);
    try {
      const headerRow = colnames.map(
        (col: string) =>
          escapeExcelFormulaLike(
            resultColumnDisplayNames[col] ?? col,
          ) as string,
      );
      const coltypes = firstResult.coltypes ?? [];
      const rows = (firstResult.data as Record<string, unknown>[]).map(row =>
        colnames.map((col: string, colIndex: number) => {
          const value = row[col];
          const cellValue =
            coltypes[colIndex] === GenericDataType.Temporal
              ? formatTemporalForExcel(value)
              : value ?? '';
          return escapeExcelFormulaLike(cellValue);
        }),
      );
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headerRow, ...rows]);
      XLSX.utils.book_append_sheet(wb, ws, 'Result');
      const filename = getDrillSelectByDownloadFilename(
        datasetName,
        currentPathFilters,
        'Result',
      );
      XLSX.writeFile(wb, filename);
    } finally {
      setResultDownloading(false);
    }
  }, [
    chartDataResult,
    resultColumnDisplayNames,
    datasetName,
    currentPathFilters,
  ]);

  const handleDownloadRawData = useCallback(async () => {
    if (!rawDataResult || !dataset) return;
    setRawDataDownloading(true);
    try {
      const { data, colnames, coltypes, total_count } = rawDataResult;
      let allData: Record<string, unknown>[] = data;

      if (!rawDataAllLoaded && total_count > data.length) {
        // Re-fetch everything with a larger page size to minimise round-trips.
        const preparedFormData = {
          ...formData,
          adhoc_filters: allResolvedFilters,
          extra_form_data: {
            ...(formData.extra_form_data || {}),
            adhoc_filters: [],
            filters: [],
          },
        };
        const payload = getDrillPayload(preparedFormData);
        const bulkTotalPages = Math.ceil(total_count / BULK_FETCH_PAGE_SIZE);
        const allBulkPages = Array.from(
          { length: bulkTotalPages },
          (_, i) => i + 1,
        );
        allData = await fetchAllPages(allBulkPages, page =>
          getDatasourceSamples(
            datasourceType,
            Number(datasourceId),
            false,
            payload ?? {},
            BULK_FETCH_PAGE_SIZE,
            page,
          ),
        );
      }

      const headerRow = colnames.map(
        (col: string) =>
          escapeExcelFormulaLike(
            rawDataColumnDisplayNames[col] ?? col,
          ) as string,
      );
      const rows = allData.map(row =>
        colnames.map((col: string, colIndex: number) => {
          const value = row[col];
          const cellValue =
            coltypes[colIndex] === GenericDataType.Temporal
              ? formatTemporalForExcel(value)
              : value ?? '';
          return escapeExcelFormulaLike(cellValue);
        }),
      );
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headerRow, ...rows]);
      XLSX.utils.book_append_sheet(wb, ws, 'Data');
      const filename = getDrillSelectByDownloadFilename(
        datasetName,
        currentPathFilters,
        'Raw',
      );
      XLSX.writeFile(wb, filename);
    } catch (err) {
      addDangerToast(
        (err as Error)?.message ?? t('Failed to download raw data'),
      );
    } finally {
      setRawDataDownloading(false);
    }
  }, [
    rawDataResult,
    rawDataAllLoaded,
    rawDataColumnDisplayNames,
    formData,
    allResolvedFilters,
    datasourceType,
    datasourceId,
    dataset,
    datasetName,
    currentPathFilters,
    addDangerToast,
  ]);

  if (!showModal) {
    return null;
  }

  if (loading || !dataset) {
    return (
      <Modal
        show
        onHide={onHideModal}
        title={t('Drill Select By')}
        footer={null}
        closable
      >
        <Loading />
      </Modal>
    );
  }

  if (!effectiveGroupbyFieldName) {
    return (
      <Modal
        show
        onHide={onHideModal}
        title={t('Drill Select By')}
        footer={null}
        closable
      >
        {t(
          'Could not determine chart dimension. Drill Select By is not available for this chart.',
        )}
      </Modal>
    );
  }

  const LIST_WIDTH = theme.gridUnit * 50;

  return (
    <Modal
      show
      onHide={onHideModal}
      title={t('Drill Select By')}
      footer={null}
      closable
      width="90vw"
      bodyStyle={{
        padding: 0,
        height: '75vh',
        minHeight: theme.gridUnit * 120,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        css={css`
          flex-shrink: 0;
          padding: ${theme.gridUnit * 2}px ${theme.gridUnit * 3}px;
          border-bottom: 1px solid ${theme.colors.grayscale.light3};
          background: ${theme.colors.grayscale.light5};
          font-size: ${theme.typography.sizes.s}px;
        `}
      >
        <div>
          <span
            css={css`
              color: ${theme.colors.grayscale.base};
              font-weight: ${theme.typography.weights.bold};
              margin-right: ${theme.gridUnit}px;
            `}
          >
            {t('Filtered by:')}
          </span>
          <button
            type="button"
            onClick={() => handleFilterPathClick(0)}
            css={css`
              display: inline-block;
              margin-right: ${theme.gridUnit * 2}px;
              padding: ${theme.gridUnit}px ${theme.gridUnit * 1.5}px;
              background: ${theme.colors.grayscale.light3};
              border: none;
              border-radius: ${theme.borderRadius}px;
              color: ${theme.colors.grayscale.dark1};
              font: inherit;
              cursor: pointer;
              &:hover {
                background: ${theme.colors.primary.light4};
                color: ${theme.colors.primary.dark1};
              }
            `}
            title={t('Go back to no filter (full data)')}
          >
            {t('No Filter')}
          </button>
          {filterPathItems.map(({ label, val }, i) => (
            <button
              key={`${label}-${i}`}
              type="button"
              onClick={() => handleFilterPathClick(i + 1)}
              css={css`
                display: inline-block;
                margin-right: ${theme.gridUnit * 2}px;
                padding: ${theme.gridUnit}px ${theme.gridUnit * 1.5}px;
                background: ${theme.colors.grayscale.light3};
                border: none;
                border-radius: ${theme.borderRadius}px;
                color: ${theme.colors.grayscale.dark1};
                font: inherit;
                cursor: pointer;
                &:hover {
                  background: ${theme.colors.primary.light4};
                  color: ${theme.colors.primary.dark1};
                }
              `}
              title={t('Go back to this level')}
            >
              {label} = {val}
            </button>
          ))}
        </div>
        {nativeFilterItems.length > 0 && (
          <div
            css={css`
              margin-top: ${theme.gridUnit}px;
              color: ${theme.colors.grayscale.base};
            `}
          >
            <span
              css={css`
                font-weight: ${theme.typography.weights.bold};
                margin-right: ${theme.gridUnit}px;
              `}
            >
              {t('Native filters:')}
            </span>
            {nativeFilterItems.map(({ label, val }, i) => (
              <span
                key={`native-${label}-${i}`}
                css={css`
                  display: inline-block;
                  margin-right: ${theme.gridUnit * 2}px;
                  padding: ${theme.gridUnit}px ${theme.gridUnit * 1.5}px;
                  background: ${theme.colors.grayscale.light4};
                  border-radius: ${theme.borderRadius}px;
                  color: ${theme.colors.grayscale.dark1};
                `}
              >
                {label} = {val}
              </span>
            ))}
          </div>
        )}
      </div>
      <div
        css={css`
          flex: 1;
          min-height: 0;
          display: flex;
          flex-direction: row;
        `}
      >
        {/* Left: dimension list (minimal width) */}
        <div
          css={css`
            width: ${LIST_WIDTH}px;
            min-width: ${LIST_WIDTH}px;
            padding: ${theme.gridUnit * 3}px;
            border-right: 1px solid ${theme.colors.grayscale.light3};
            display: flex;
            flex-direction: column;
            overflow: hidden;
          `}
        >
          <p
            css={css`
              margin-bottom: ${theme.gridUnit * 2}px;
              color: ${theme.colors.grayscale.base};
              font-size: ${theme.typography.sizes.s}px;
            `}
          >
            {t('Select a dimension')}
          </p>
          <Input
            prefix={
              <Icons.Search
                iconSize="m"
                iconColor={theme.colors.grayscale.light1}
              />
            }
            onChange={e => handleSearch(e.target.value)}
            placeholder={t('Search')}
            allowClear
            size="small"
            css={css`
              margin-bottom: ${theme.gridUnit * 2}px;
            `}
          />
          <div
            css={css`
              flex: 1;
              overflow-y: auto;
              min-height: 0;
            `}
          >
            {filteredColumns.length === 0 ? (
              <p
                css={css`
                  padding: ${theme.gridUnit * 2}px 0;
                  color: ${theme.colors.grayscale.base};
                  font-size: ${theme.typography.sizes.s}px;
                `}
              >
                {searchInput
                  ? t('No dimensions match your search.')
                  : t('No dimensions available.')}
              </p>
            ) : (
              <ul
                css={css`
                  list-style: none;
                  margin: 0;
                  padding: 0;
                `}
              >
                {filteredColumns.map((col: Column) => (
                  <li key={col.column_name}>
                    <button
                      type="button"
                      onClick={() => handleSelectColumn(col)}
                      css={css`
                        width: 100%;
                        text-align: left;
                        padding: ${theme.gridUnit * 1.5}px
                          ${theme.gridUnit * 2}px;
                        cursor: pointer;
                        border: none;
                        border-radius: ${theme.borderRadius}px;
                        background: ${selectedColumn?.column_name ===
                        col.column_name
                          ? theme.colors.primary.light4
                          : 'transparent'};
                        font: inherit;
                        color: inherit;
                        font-size: ${theme.typography.sizes.s}px;
                        &:hover {
                          background: ${theme.colors.grayscale.light4};
                        }
                      `}
                    >
                      {col.verbose_name || col.column_name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right: chart / raw data area (remaining space) */}
        <div
          css={css`
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            background: ${theme.colors.grayscale.light5};
          `}
        >
          <Tabs
            activeKey={activeTab}
            onChange={key =>
              setActiveTab(key as 'chart' | 'result' | 'raw_data')
            }
            css={css`
              flex: 1;
              min-height: 0;
              display: flex;
              flex-direction: column;
              .ant-tabs-content-holder {
                flex: 1;
                min-height: 0;
              }
              .ant-tabs-content {
                height: 100%;
              }
              .ant-tabs-tabpane {
                height: 100%;
              }
            `}
          >
            <Tabs.TabPane tab={t('Chart')} key="chart">
              <div
                css={css`
                  height: 100%;
                  display: flex;
                  flex-direction: column;
                  min-height: 0;
                `}
              >
                {!selectedColumn ? (
                  <div
                    css={css`
                      flex: 1;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      color: ${theme.colors.grayscale.base};
                      font-size: ${theme.typography.sizes.m}px;
                    `}
                  >
                    {t('Select a dimension from the list to see the chart.')}
                  </div>
                ) : chartDataLoading ? (
                  <Loading />
                ) : chartDataResult && drilledFormData && dataset ? (
                  <div
                    css={css`
                      flex: 1;
                      min-height: 0;
                      padding: ${theme.gridUnit * 2}px;
                    `}
                  >
                    <DrillByChart
                      dataset={{ ...dataset, verbose_map: verboseMap }}
                      formData={drilledFormData}
                      result={chartDataResult}
                      onContextMenu={handleModalChartContextMenu}
                      inContextMenu={innerMenuVisible}
                    />
                  </div>
                ) : (
                  <div
                    css={css`
                      flex: 1;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      color: ${theme.colors.grayscale.base};
                    `}
                  >
                    {t('Failed to load chart data.')}
                  </div>
                )}
              </div>
            </Tabs.TabPane>
            <Tabs.TabPane tab={t('Result')} key="result">
              <div
                css={css`
                  height: 100%;
                  display: flex;
                  flex-direction: column;
                  min-height: 0;
                  padding: ${theme.gridUnit * 2}px;
                  overflow: auto;
                `}
              >
                {!selectedColumn ? (
                  <div
                    css={css`
                      flex: 1;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      color: ${theme.colors.grayscale.base};
                      font-size: ${theme.typography.sizes.m}px;
                    `}
                  >
                    {t(
                      'Select a dimension from the list to see the result table.',
                    )}
                  </div>
                ) : chartDataLoading ? (
                  <Loading />
                ) : chartDataResult &&
                  chartDataResult.length > 0 &&
                  drilledFormData ? (
                  <div
                    css={css`
                      flex: 1;
                      min-height: 0;
                      display: flex;
                      flex-direction: column;
                    `}
                  >
                    <div
                      css={css`
                        display: flex;
                        align-items: center;
                        gap: ${theme.gridUnit * 2}px;
                        margin-bottom: ${theme.gridUnit * 2}px;
                        flex-shrink: 0;
                      `}
                    >
                      <Input
                        prefix={
                          <Icons.Search
                            iconSize="m"
                            iconColor={theme.colors.grayscale.light1}
                          />
                        }
                        value={resultSearchInput}
                        onChange={e => setResultSearchInput(e.target.value)}
                        placeholder={t('Search in table')}
                        allowClear
                        size="small"
                        css={css`
                          width: ${theme.gridUnit * 40}px;
                        `}
                      />
                      <span
                        css={css`
                          font-size: ${theme.typography.sizes.s}px;
                          color: ${theme.colors.grayscale.base};
                        `}
                      >
                        {resultSearchInput.trim()
                          ? t(
                              'Showing %s of %s rows',
                              filteredResultData.length,
                              resultData.length,
                            )
                          : t('%s rows', resultData.length)}
                      </span>
                      <Button
                        size="small"
                        onClick={handleDownloadResult}
                        loading={resultDownloading}
                        disabled={!resultData.length}
                      >
                        {t('Download')}
                      </Button>
                    </div>
                    <div
                      css={css`
                        flex: 1;
                        min-height: 0;
                        overflow: auto;
                      `}
                    >
                      <Table
                        data={filteredResultData}
                        columns={resultTableColumns}
                        size={TableSize.Small}
                        usePagination={false}
                        virtualize
                      />
                    </div>
                  </div>
                ) : (
                  <div
                    css={css`
                      flex: 1;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      color: ${theme.colors.grayscale.base};
                    `}
                  >
                    {t('Failed to load chart data.')}
                  </div>
                )}
              </div>
            </Tabs.TabPane>
            <Tabs.TabPane tab={t('Raw Data')} key="raw_data">
              <div
                css={css`
                  height: 100%;
                  display: flex;
                  flex-direction: column;
                  min-height: 0;
                  padding: ${theme.gridUnit * 2}px;
                `}
              >
                {rawDataLoading ? (
                  <Loading />
                ) : rawDataError ? (
                  <pre
                    css={css`
                      margin: 0;
                      color: ${theme.colors.error.base};
                    `}
                  >
                    {rawDataError}
                  </pre>
                ) : rawDataResult && rawDataResult.data.length > 0 ? (
                  <>
                    <div
                      css={css`
                        display: flex;
                        flex-wrap: wrap;
                        align-items: center;
                        gap: ${theme.gridUnit * 2}px;
                        margin-bottom: ${theme.gridUnit * 2}px;
                        flex-shrink: 0;
                      `}
                    >
                      <Input
                        prefix={
                          <Icons.Search
                            iconSize="m"
                            iconColor={theme.colors.grayscale.light1}
                          />
                        }
                        value={rawDataSearchInput}
                        onChange={e => setRawDataSearchInput(e.target.value)}
                        placeholder={t('Search in table')}
                        allowClear
                        size="small"
                        css={css`
                          width: ${theme.gridUnit * 40}px;
                        `}
                      />
                      <span
                        css={css`
                          font-size: ${theme.typography.sizes.s}px;
                          color: ${theme.colors.grayscale.base};
                        `}
                      >
                        {rawDataSearchInput.trim()
                          ? t(
                              'Showing %s of %s rows (Total: %s)',
                              filteredRawData.length,
                              rawDataResult.data.length,
                              rawDataResult.total_count,
                            )
                          : t(
                              'Showing %s of %s rows',
                              rawDataResult.data.length,
                              rawDataResult.total_count,
                            )}
                      </span>
                      {!rawDataAllLoaded &&
                        rawDataTotalPages > 1 &&
                        !rawDataSearchInput.trim() && (
                          <>
                            <span
                              css={css`
                                font-size: ${theme.typography.sizes.s}px;
                                color: ${theme.colors.grayscale.base};
                              `}
                            >
                              {t(
                                'Page %s of %s',
                                rawDataPage,
                                rawDataTotalPages,
                              )}
                            </span>
                            <Button
                              size="small"
                              disabled={rawDataPage <= 1}
                              onClick={() =>
                                setRawDataPage(p => Math.max(1, p - 1))
                              }
                            >
                              {t('Previous')}
                            </Button>
                            <Button
                              size="small"
                              disabled={rawDataPage >= rawDataTotalPages}
                              onClick={() =>
                                setRawDataPage(p =>
                                  Math.min(rawDataTotalPages, p + 1),
                                )
                              }
                            >
                              {t('Next')}
                            </Button>
                          </>
                        )}
                      {!rawDataAllLoaded &&
                        rawDataResult.total_count > rawDataResult.data.length &&
                        !rawDataSearchInput.trim() && (
                          <Button
                            size="small"
                            onClick={handleLoadAllRawData}
                            loading={rawDataLoading}
                          >
                            {t('Load all')}
                          </Button>
                        )}
                      <Button
                        size="small"
                        onClick={handleDownloadRawData}
                        loading={rawDataDownloading}
                        disabled={!rawDataResult?.data?.length}
                      >
                        {t('Download')}
                      </Button>
                    </div>
                    <div
                      css={css`
                        flex: 1;
                        min-height: 0;
                        overflow: auto;
                      `}
                    >
                      <Table
                        data={filteredRawData}
                        columns={rawDataTableColumns}
                        size={TableSize.Small}
                        usePagination={false}
                        virtualize
                      />
                    </div>
                  </>
                ) : rawDataResult && rawDataResult.data.length === 0 ? (
                  <EmptyStateMedium
                    image="document.svg"
                    title={t('No rows were returned for this dataset')}
                  />
                ) : (
                  <div
                    css={css`
                      flex: 1;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      color: ${theme.colors.grayscale.base};
                      font-size: ${theme.typography.sizes.s}px;
                    `}
                  >
                    {t('Switch to Raw Data tab to load filtered dataset rows.')}
                  </div>
                )}
              </div>
            </Tabs.TabPane>
          </Tabs>
        </div>
      </div>
      {/* Inner context menu: right-click on chart inside modal to drill one level deeper */}
      {innerMenuVisible &&
        ReactDOM.createPortal(
          <Dropdown
            visible={innerMenuVisible}
            onVisibleChange={visible => {
              if (!visible) {
                setInnerMenuVisible(false);
                setInnerMenuFilters(null);
              }
            }}
            overlay={
              <Menu
                className="drill-select-by-inner-context-menu"
                data-test="drill-select-by-inner-context-menu"
              >
                {(() => {
                  const drillFilters = innerMenuFilters?.drillToDetail ?? [];
                  if (drillFilters.length > 1) {
                    return (
                      <Menu.SubMenu
                        key="drill-select-by-submenu"
                        title={t('Drill Select By')}
                        popupOffset={[0, 4]}
                      >
                        {drillFilters.map((filter, index) => (
                          <Menu.Item
                            key={`drill-select-by-filter-${index}`}
                            onClick={() => handleInnerDrillSelectBy([filter])}
                          >
                            {`${getFilterColumnName(filter) ?? t('Column')} = ${
                              filter.formattedVal ?? filter.val ?? ''
                            }`}
                          </Menu.Item>
                        ))}
                        <Menu.Divider key="drill-select-by-divider" />
                        <Menu.Item
                          key="drill-select-by-all"
                          onClick={() => handleInnerDrillSelectBy(drillFilters)}
                        >
                          {t('All filters')}
                        </Menu.Item>
                      </Menu.SubMenu>
                    );
                  }
                  return (
                    <Menu.Item
                      key="drill-select-by"
                      onClick={() => handleInnerDrillSelectBy()}
                    >
                      {t('Drill Select By')}
                    </Menu.Item>
                  );
                })()}
              </Menu>
            }
            trigger={['click']}
          >
            <span
              css={css`
                position: fixed;
                left: ${innerMenuPosition.x}px;
                top: ${innerMenuPosition.y}px;
                width: 1px;
                height: 1px;
                visibility: hidden;
                pointer-events: none;
              `}
            />
          </Dropdown>,
          document.body,
        )}
    </Modal>
  );
}
