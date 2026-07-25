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
  cloneElement,
  ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSelector } from 'react-redux';
import {
  BinaryQueryObjectFilterClause,
  css,
  ensureIsArray,
  GenericDataType,
  JsonObject,
  QueryFormData,
  t,
  useTheme,
} from '@superset-ui/core';
import * as XLSX from 'xlsx';
import { useResizeDetector } from 'react-resize-detector';
import Loading from 'src/components/Loading';
import BooleanCell from 'src/components/Table/cell-renderers/BooleanCell';
import NullCell from 'src/components/Table/cell-renderers/NullCell';
import TimeCell from 'src/components/Table/cell-renderers/TimeCell';
import { EmptyStateMedium } from 'src/components/EmptyState';
import { getDatasourceSamples } from 'src/components/Chart/chartAction';
import Table, { ColumnsType, TableSize } from 'src/components/Table';
import HeaderWithRadioGroup from 'src/components/Table/header-renderers/HeaderWithRadioGroup';
import { ResourceStatus } from 'src/hooks/apiResources/apiResources';
import { useDatasetMetadataBar } from 'src/features/datasets/metadataBar/useDatasetMetadataBar';
import { useDebounceValue } from 'src/hooks/useDebounceValue';
import { SLOW_DEBOUNCE } from 'src/constants';
import TableControls from './DrillDetailTableControls';
import { getDrillDownloadFilename, getDrillPayload } from './utils';
import { ResultsPage } from './types';

const PAGE_SIZE = 50;

interface DataType {
  [key: string]: any;
}

/** Format a temporal value for Excel so it shows as readable date, not Unix timestamp. */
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

/**
 * Escape a value for Excel so strings that start with =, +, -, or @
 * are not interpreted as formulas (avoids formula-audit arrows and broken refs).
 */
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

// Must be outside of the main component due to problems in
// react-resize-detector with conditional rendering
// https://github.com/maslianok/react-resize-detector/issues/178
function Resizable({ children }: { children: ReactElement }) {
  const { ref, height } = useResizeDetector();
  return (
    <div ref={ref} css={{ flex: 1 }}>
      {cloneElement(children, { height })}
    </div>
  );
}

enum TimeFormatting {
  Original,
  Formatted,
}

export default function DrillDetailPane({
  chartName,
  formData,
  initialFilters,
}: {
  chartName?: string;
  formData: QueryFormData;
  initialFilters: BinaryQueryObjectFilterClause[];
}) {
  const theme = useTheme();
  const [pageIndex, setPageIndex] = useState(0);
  const lastPageIndex = useRef(pageIndex);
  const [filters, setFilters] = useState(initialFilters);
  const [isLoading, setIsLoading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [fullDataCache, setFullDataCache] = useState<{
    colNames: string[];
    colTypes: GenericDataType[];
    data: Record<string, any>[];
  } | null>(null);
  const [isSearchLoading, setIsSearchLoading] = useState(false);
  const [responseError, setResponseError] = useState('');
  const [resultsPages, setResultsPages] = useState<Map<number, ResultsPage>>(
    new Map(),
  );
  const [timeFormatting, setTimeFormatting] = useState<
    Record<string, TimeFormatting>
  >({});

  const debouncedSearchTerm = useDebounceValue(searchTerm, SLOW_DEBOUNCE);

  const SAMPLES_ROW_LIMIT = useSelector(
    (state: { common: { conf: JsonObject } }) =>
      state.common.conf.SAMPLES_ROW_LIMIT,
  );

  // Extract datasource ID/type from string ID
  const [datasourceId, datasourceType] = useMemo(
    () => formData.datasource.split('__'),
    [formData.datasource],
  );

  const { metadataBar, status: metadataBarStatus } = useDatasetMetadataBar({
    datasetId: datasourceId,
  });
  // Get page of results
  const resultsPage = useMemo(() => {
    const nextResultsPage = resultsPages.get(pageIndex);
    if (nextResultsPage) {
      lastPageIndex.current = pageIndex;
      return nextResultsPage;
    }

    return resultsPages.get(lastPageIndex.current);
  }, [pageIndex, resultsPages]);

  const mappedColumns: ColumnsType<DataType> = useMemo(
    () =>
      resultsPage?.colNames.map((column, index) => ({
        key: column,
        dataIndex: column,
        title:
          resultsPage?.colTypes[index] === GenericDataType.Temporal ? (
            <HeaderWithRadioGroup
              headerTitle={column}
              groupTitle={t('Formatting')}
              groupOptions={[
                { label: t('Original value'), value: TimeFormatting.Original },
                {
                  label: t('Formatted value'),
                  value: TimeFormatting.Formatted,
                },
              ]}
              value={
                timeFormatting[column] === TimeFormatting.Original
                  ? TimeFormatting.Original
                  : TimeFormatting.Formatted
              }
              onChange={value =>
                setTimeFormatting(state => ({
                  ...state,
                  [column]: value as unknown as TimeFormatting,
                }))
              }
            />
          ) : (
            column
          ),
        render: value => {
          if (value === true || value === false) {
            return <BooleanCell value={value} />;
          }
          if (value === null) {
            return <NullCell />;
          }
          if (
            resultsPage?.colTypes[index] === GenericDataType.Temporal &&
            timeFormatting[column] !== TimeFormatting.Original &&
            (typeof value === 'number' || value instanceof Date)
          ) {
            return <TimeCell value={value} />;
          }
          return String(value);
        },
        width: 150,
      })) || [],
    [resultsPage?.colNames, resultsPage?.colTypes, timeFormatting],
  );

  const data: DataType[] = useMemo(
    () =>
      resultsPage?.data.map(
        (row, index) =>
          resultsPage?.colNames.reduce<DataType>(
            (acc, curr) => ({ ...acc, [curr]: row[curr] }),
            { key: index },
          ),
      ) || [],
    [resultsPage?.colNames, resultsPage?.data],
  );

  // Clear cache on reload button click
  const handleReload = useCallback(() => {
    setResponseError('');
    setResultsPages(new Map());
    setPageIndex(0);
  }, []);

  // Download all pages as Excel (chart name + filter in filename)
  const handleDownload = useCallback(async () => {
    const total = resultsPage?.total;
    if (total === undefined || total === 0) return;
    const jsonPayload = getDrillPayload(formData, filters) ?? {};
    const rowLimit = Math.min(total, SAMPLES_ROW_LIMIT);
    const totalPages = Math.ceil(rowLimit / PAGE_SIZE);
    let colNames: string[] = [];
    const allData: Record<string, any>[] = [];
    setIsDownloading(true);
    try {
      const pagePromises = Array.from({ length: totalPages }, (_, i) =>
        getDatasourceSamples(
          datasourceType,
          datasourceId,
          false,
          jsonPayload,
          PAGE_SIZE,
          i + 1,
        ),
      );
      const responses = await Promise.all(pagePromises);
      colNames = ensureIsArray(responses[0]?.colnames);
      const colTypes = ensureIsArray(responses[0]?.coltypes);
      responses.forEach(res => allData.push(...(res.data || [])));
      const wb = XLSX.utils.book_new();
      const headerRow = colNames.map(name =>
        escapeExcelFormulaLike(name),
      ) as string[];
      const rows = allData.map(row =>
        colNames.map((col, colIndex) => {
          const value = row[col];
          const cellValue =
            colTypes[colIndex] === GenericDataType.Temporal
              ? formatTemporalForExcel(value)
              : value ?? '';
          return escapeExcelFormulaLike(cellValue);
        }),
      );
      const sheetData = [headerRow, ...rows];
      const ws = XLSX.utils.aoa_to_sheet(sheetData);
      XLSX.utils.book_append_sheet(wb, ws, 'Data');
      const filename = getDrillDownloadFilename(chartName ?? '', filters);
      XLSX.writeFile(wb, filename);
    } finally {
      setIsDownloading(false);
    }
  }, [
    chartName,
    datasourceId,
    datasourceType,
    filters,
    formData,
    resultsPage?.total,
    SAMPLES_ROW_LIMIT,
  ]);

  // When search is cleared, drop full-data cache to free memory
  useEffect(() => {
    if (!debouncedSearchTerm.trim()) {
      setFullDataCache(null);
      setPageIndex(0);
    }
  }, [debouncedSearchTerm]);

  // When user has typed a search term, fetch all pages once and cache for filtering
  useEffect(() => {
    const term = debouncedSearchTerm.trim();
    if (!term || fullDataCache !== null) return;
    const total = resultsPage?.total;
    if (total === undefined || total === 0) return;
    const jsonPayload = getDrillPayload(formData, filters) ?? {};
    const rowLimit = Math.min(total, SAMPLES_ROW_LIMIT);
    const totalPages = Math.ceil(rowLimit / PAGE_SIZE);
    setIsSearchLoading(true);
    const pagePromises = Array.from({ length: totalPages }, (_, i) =>
      getDatasourceSamples(
        datasourceType,
        datasourceId,
        false,
        jsonPayload,
        PAGE_SIZE,
        i + 1,
      ),
    );
    Promise.all(pagePromises)
      .then(responses => {
        const colNames = ensureIsArray(responses[0]?.colnames);
        const colTypes = ensureIsArray(responses[0]?.coltypes);
        const data: Record<string, any>[] = [];
        responses.forEach(res => data.push(...(res.data || [])));
        setFullDataCache({ colNames, colTypes, data });
        setPageIndex(0);
      })
      .finally(() => setIsSearchLoading(false));
  }, [
    SAMPLES_ROW_LIMIT,
    datasourceId,
    datasourceType,
    debouncedSearchTerm,
    filters,
    formData,
    fullDataCache,
    resultsPage?.total,
  ]);

  // Filter cached data by search term (match any column, case-insensitive)
  const searchFilteredData = useMemo(() => {
    const term = debouncedSearchTerm.trim().toLowerCase();
    if (!term || !fullDataCache) return [];
    return fullDataCache.data.filter(row =>
      fullDataCache.colNames.some(col =>
        String(row[col] ?? '')
          .toLowerCase()
          .includes(term),
      ),
    );
  }, [debouncedSearchTerm, fullDataCache]);

  const isSearchMode = debouncedSearchTerm.trim() !== '';

  // Table data when in search mode (filtered rows, same row shape as data)
  const searchData: DataType[] = useMemo(
    () =>
      searchFilteredData.map((row, index) =>
        (fullDataCache?.colNames ?? []).reduce<DataType>(
          (acc, curr) => ({ ...acc, [curr]: row[curr] }),
          { key: index },
        ),
      ),
    [searchFilteredData, fullDataCache?.colNames],
  );

  // Clear cache and reset page index if filters change
  useEffect(() => {
    setResponseError('');
    setResultsPages(new Map());
    setPageIndex(0);
    setFullDataCache(null);
    setSearchTerm('');
  }, [filters]);

  // Update cache order if page in cache
  useEffect(() => {
    if (
      resultsPages.has(pageIndex) &&
      [...resultsPages.keys()].at(-1) !== pageIndex
    ) {
      const nextResultsPages = new Map(resultsPages);
      nextResultsPages.delete(pageIndex);
      setResultsPages(
        nextResultsPages.set(
          pageIndex,
          resultsPages.get(pageIndex) as ResultsPage,
        ),
      );
    }
  }, [pageIndex, resultsPages]);

  // Download page of results & trim cache if page not in cache
  useEffect(() => {
    if (!responseError && !isLoading && !resultsPages.has(pageIndex)) {
      setIsLoading(true);
      const jsonPayload = getDrillPayload(formData, filters) ?? {};
      const cachePageLimit = Math.ceil(SAMPLES_ROW_LIMIT / PAGE_SIZE);
      getDatasourceSamples(
        datasourceType,
        datasourceId,
        false,
        jsonPayload,
        PAGE_SIZE,
        pageIndex + 1,
      )
        .then(response => {
          setResultsPages(
            new Map([
              ...[...resultsPages.entries()].slice(-cachePageLimit + 1),
              [
                pageIndex,
                {
                  total: response.total_count,
                  data: response.data,
                  colNames: ensureIsArray(response.colnames),
                  colTypes: ensureIsArray(response.coltypes),
                },
              ],
            ]),
          );
          setResponseError('');
        })
        .catch(error => {
          setResponseError(`${error.name}: ${error.message}`);
        })
        .finally(() => {
          setIsLoading(false);
        });
    }
  }, [
    SAMPLES_ROW_LIMIT,
    datasourceId,
    datasourceType,
    filters,
    formData,
    isLoading,
    pageIndex,
    responseError,
    resultsPages,
  ]);

  const bootstrapping =
    (!responseError && !resultsPages.size) ||
    metadataBarStatus === ResourceStatus.Loading;

  const allowHTML = formData.allow_render_html ?? true;

  let tableContent = null;
  if (responseError) {
    // Render error if page download failed
    tableContent = (
      <pre
        css={css`
          margin-top: ${theme.gridUnit * 4}px;
        `}
      >
        {responseError}
      </pre>
    );
  } else if (bootstrapping) {
    // Render loading if first page hasn't loaded
    tableContent = <Loading />;
  } else if (resultsPage?.total === 0 && !isSearchMode) {
    // Render empty state if no results are returned for page
    const title = t('No rows were returned for this dataset');
    tableContent = <EmptyStateMedium image="document.svg" title={title} />;
  } else if (isSearchMode) {
    // Search mode: show loading, empty, or filtered table
    if (isSearchLoading && !fullDataCache) {
      tableContent = <Loading />;
    } else if (fullDataCache && searchFilteredData.length === 0) {
      tableContent = (
        <EmptyStateMedium
          image="document.svg"
          title={`${t('No matching rows')} "${debouncedSearchTerm.trim()}"`}
        />
      );
    } else if (fullDataCache) {
      tableContent = (
        <Resizable>
          <Table
            data={searchData}
            columns={mappedColumns}
            size={TableSize.Small}
            defaultPageSize={PAGE_SIZE}
            recordCount={searchFilteredData.length}
            usePagination
            loading={isSearchLoading}
            onChange={pagination =>
              setPageIndex(pagination.current ? pagination.current - 1 : 0)
            }
            resizable
            virtualize
            allowHTML={allowHTML}
          />
        </Resizable>
      );
    } else {
      tableContent = <Loading />;
    }
  } else {
    // Render table if at least one page has successfully loaded
    tableContent = (
      <Resizable>
        <Table
          data={data}
          columns={mappedColumns}
          size={TableSize.Small}
          defaultPageSize={PAGE_SIZE}
          recordCount={resultsPage?.total}
          usePagination
          loading={isLoading}
          onChange={pagination =>
            setPageIndex(pagination.current ? pagination.current - 1 : 0)
          }
          resizable
          virtualize
          allowHTML={allowHTML}
        />
      </Resizable>
    );
  }

  return (
    <>
      {!bootstrapping && metadataBar}
      {!bootstrapping && (
        <TableControls
          filters={filters}
          setFilters={setFilters}
          totalCount={
            isSearchMode ? searchFilteredData.length : resultsPage?.total
          }
          loading={isSearchMode ? isSearchLoading : isLoading}
          onReload={handleReload}
          onDownload={handleDownload}
          isDownloading={isDownloading}
          searchTerm={searchTerm}
          onSearchChange={setSearchTerm}
        />
      )}
      {tableContent}
    </>
  );
}
