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
import { useCallback, useMemo } from 'react';
import { MinusSquareOutlined, PlusSquareOutlined } from '@ant-design/icons';
import {
  AdhocMetric,
  BinaryQueryObjectFilterClause,
  CurrencyFormatter,
  DataRecordValue,
  FeatureFlag,
  getColumnLabel,
  getNumberFormatter,
  getSelectedText,
  isAdhocColumn,
  isFeatureEnabled,
  isPhysicalColumn,
  NumberFormatter,
  styled,
  t,
  useTheme,
} from '@superset-ui/core';
import {
  FilterType,
  MetricsLayoutEnum,
  PivotTableProps,
  PivotTableStylesProps,
  SelectedFiltersType,
} from './types';
import { aggregatorTemplates, PivotTable, sortAs } from './react-pivottable';

const Styles = styled.div<PivotTableStylesProps>`
  ${({ height, width, margin }) => `
      margin: ${margin}px;
      height: ${height - margin * 2}px;
      width: ${
        typeof width === 'string' ? parseInt(width, 10) : width - margin * 2
      }px;
      white-space: nowrap;
 `}
`;

const PivotTableWrapper = styled.div`
  height: 100%;
  max-width: inherit;
  overflow: auto;
`;

const METRIC_KEY = t('Metric');
const vals = ['value'];

/**
 * Safe formula evaluator without using eval() to avoid CSP issues
 * Supports: +, -, *, /, parentheses, and column references
 */
function evaluateFormula(
  formula: string,
  record: Record<string, any>,
): number | null {
  try {
    // Step 1: Replace column references with numeric values
    let processedFormula = formula.trim();

    // Replace [Column Name] patterns first
    processedFormula = processedFormula.replace(
      /\[([^\]]+)\]/g,
      (match, colName) => {
        const trimmedColName = colName.trim();
        const value = record[trimmedColName];
        if (value === null || value === undefined) {
          // eslint-disable-next-line no-console
          console.warn(
            `Column "${trimmedColName}" not found. Available:`,
            Object.keys(record),
          );
          return '0';
        }
        const numValue =
          typeof value === 'number' ? value : parseFloat(String(value));
        const result = !Number.isNaN(numValue) ? String(numValue) : '0';
        return result;
      },
    );

    // Replace column names (without brackets)
    processedFormula = processedFormula.replace(
      /\b([A-Za-z_][A-Za-z0-9_]*)\b/g,
      (match, colName) => {
        // Skip if it's already a number
        if (/^[0-9]+(\.[0-9]+)?$/.test(match)) {
          return match;
        }
        // Skip function names
        if (
          [
            'SUM',
            'AVG',
            'MAX',
            'MIN',
            'IF',
            'AND',
            'OR',
            'ABS',
            'ROUND',
          ].includes(match.toUpperCase())
        ) {
          return match;
        }
        // Try to find the column value
        const value = record[colName];
        if (value !== null && value !== undefined) {
          const numValue =
            typeof value === 'number' ? value : parseFloat(String(value));
          return !Number.isNaN(numValue) ? String(numValue) : '0';
        }
        return '0';
      },
    );

    // Step 2: Parse and evaluate using a simple recursive descent parser
    // This avoids eval() and CSP issues
    let index = 0;

    const skipWhitespace = (): void => {
      while (
        index < processedFormula.length &&
        /\s/.test(processedFormula[index])
      ) {
        index += 1;
      }
    };

    // Declare functions first (will be defined below) - using let for mutual recursion
    let parseFactor: () => number;
    let parseTerm: () => number;
    let parseExpression: () => number;

    // eslint-disable-next-line prefer-const
    parseFactor = (): number => {
      skipWhitespace();
      if (index >= processedFormula.length) {
        return 0;
      }

      if (processedFormula[index] === '(') {
        index += 1; // consume '('
        const result = parseExpression();
        skipWhitespace();
        if (
          index < processedFormula.length &&
          processedFormula[index] === ')'
        ) {
          index += 1; // consume ')'
        }
        return result;
      }

      if (processedFormula[index] === '-') {
        index += 1;
        return -parseFactor();
      }

      if (processedFormula[index] === '+') {
        index += 1;
        return parseFactor();
      }

      // Parse number (including decimals and scientific notation)
      let numStr = '';
      let hasDigit = false;

      // Optional sign
      if (
        index < processedFormula.length &&
        (processedFormula[index] === '+' || processedFormula[index] === '-')
      ) {
        numStr += processedFormula[index];
        index += 1;
      }

      // Integer part
      while (
        index < processedFormula.length &&
        /\d/.test(processedFormula[index])
      ) {
        numStr += processedFormula[index];
        hasDigit = true;
        index += 1;
      }

      // Decimal point and fractional part
      if (index < processedFormula.length && processedFormula[index] === '.') {
        numStr += processedFormula[index];
        index += 1;
        while (
          index < processedFormula.length &&
          /\d/.test(processedFormula[index])
        ) {
          numStr += processedFormula[index];
          hasDigit = true;
          index += 1;
        }
      }

      // Scientific notation (e/E followed by optional sign and digits)
      if (
        hasDigit &&
        index < processedFormula.length &&
        (processedFormula[index] === 'e' || processedFormula[index] === 'E')
      ) {
        numStr += processedFormula[index];
        index += 1;
        if (
          index < processedFormula.length &&
          (processedFormula[index] === '+' || processedFormula[index] === '-')
        ) {
          numStr += processedFormula[index];
          index += 1;
        }
        while (
          index < processedFormula.length &&
          /\d/.test(processedFormula[index])
        ) {
          numStr += processedFormula[index];
          index += 1;
        }
      }

      if (!hasDigit) {
        // eslint-disable-next-line no-console
        console.warn(
          `No number found at position ${index} in formula:`,
          formula,
        );
        return 0;
      }

      const num = parseFloat(numStr);
      if (Number.isNaN(num)) {
        // eslint-disable-next-line no-console
        console.warn(`Failed to parse number "${numStr}" in formula:`, formula);
        return 0;
      }
      return num;
    };

    // eslint-disable-next-line prefer-const
    parseTerm = (): number => {
      let result = parseFactor();
      while (
        index < processedFormula.length &&
        (processedFormula[index] === '*' || processedFormula[index] === '/')
      ) {
        const op = processedFormula[index];
        index += 1;
        const factor = parseFactor();
        if (op === '*') {
          result *= factor;
        } else {
          if (factor === 0) {
            // eslint-disable-next-line no-console
            console.warn('Division by zero in formula:', formula);
            return 0;
          }
          result /= factor;
        }
      }
      return result;
    };

    parseExpression = (): number => {
      let result = parseTerm();
      while (
        index < processedFormula.length &&
        (processedFormula[index] === '+' || processedFormula[index] === '-')
      ) {
        const op = processedFormula[index];
        index += 1;
        const term = parseTerm();
        result = op === '+' ? result + term : result - term;
      }
      return result;
    };

    const result = parseExpression();
    // Validate result
    if (Number.isNaN(result) || !Number.isFinite(result)) {
      // eslint-disable-next-line no-console
      console.warn(
        'Formula evaluation resulted in NaN or Infinity:',
        formula,
        'Processed:',
        processedFormula,
      );
      return 0;
    }

    return result;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(
      'Formula evaluation error:',
      e,
      'Formula:',
      formula,
      'Record keys:',
      Object.keys(record),
    );
    return 0;
  }
}

const StyledPlusSquareOutlined = styled(PlusSquareOutlined)`
  stroke: ${({ theme }) => theme.colors.grayscale.light2};
  stroke-width: 16px;
`;

const StyledMinusSquareOutlined = styled(MinusSquareOutlined)`
  stroke: ${({ theme }) => theme.colors.grayscale.light2};
  stroke-width: 16px;
`;

const aggregatorsFactory = (formatter: NumberFormatter) => ({
  Count: aggregatorTemplates.count(formatter),
  'Count Unique Values': aggregatorTemplates.countUnique(formatter),
  'List Unique Values': aggregatorTemplates.listUnique(', ', formatter),
  Sum: aggregatorTemplates.sum(formatter),
  Average: aggregatorTemplates.average(formatter),
  Median: aggregatorTemplates.median(formatter),
  'Sample Variance': aggregatorTemplates.var(1, formatter),
  'Sample Standard Deviation': aggregatorTemplates.stdev(1, formatter),
  Minimum: aggregatorTemplates.min(formatter),
  Maximum: aggregatorTemplates.max(formatter),
  First: aggregatorTemplates.first(formatter),
  Last: aggregatorTemplates.last(formatter),
  'Sum as Fraction of Total': aggregatorTemplates.fractionOf(
    aggregatorTemplates.sum(),
    'total',
    formatter,
  ),
  'Sum as Fraction of Rows': aggregatorTemplates.fractionOf(
    aggregatorTemplates.sum(),
    'row',
    formatter,
  ),
  'Sum as Fraction of Columns': aggregatorTemplates.fractionOf(
    aggregatorTemplates.sum(),
    'col',
    formatter,
  ),
  'Count as Fraction of Total': aggregatorTemplates.fractionOf(
    aggregatorTemplates.count(),
    'total',
    formatter,
  ),
  'Count as Fraction of Rows': aggregatorTemplates.fractionOf(
    aggregatorTemplates.count(),
    'row',
    formatter,
  ),
  'Count as Fraction of Columns': aggregatorTemplates.fractionOf(
    aggregatorTemplates.count(),
    'col',
    formatter,
  ),
});

/* If you change this logic, please update the corresponding Python
 * function (https://github.com/apache/superset/blob/master/superset/charts/post_processing.py),
 * or reach out to @betodealmeida.
 */
export default function PivotTableChart(props: PivotTableProps) {
  const {
    data,
    height,
    width,
    groupbyRows: groupbyRowsRaw,
    groupbyColumns: groupbyColumnsRaw,
    metrics,
    pivotMetrics,
    colOrder,
    rowOrder,
    aggregateFunction,
    metricAggregationMapping,
    transposePivot,
    combineMetric,
    rowSubtotalPosition,
    colSubtotalPosition,
    colTotals,
    colSubTotals,
    rowTotals,
    rowSubTotals,
    rowSubtotalLevels,
    rowSubtotalColumns,
    totalNumericRows,
    frozenRowColumns,
    showCumulativeColumns,
    cumulativeMetrics,
    cumulativeColumnNames,
    customCalculatedColumns,
    valueFormat,
    currencyFormat,
    emitCrossFilters,
    setDataMask,
    selectedFilters,
    verboseMap,
    columnFormats,
    currencyFormats,
    metricsLayout,
    metricColorFormatters,
    dateFormatters,
    onContextMenu,
    timeGrainSqla,
  } = props;

  const theme = useTheme();
  const defaultFormatter = useMemo(
    () =>
      currencyFormat?.symbol
        ? new CurrencyFormatter({
            currency: currencyFormat,
            d3Format: valueFormat,
          })
        : getNumberFormatter(valueFormat),
    [valueFormat, currencyFormat],
  );
  const customFormatsArray = useMemo(
    () =>
      Array.from(
        new Set([
          ...Object.keys(columnFormats || {}),
          ...Object.keys(currencyFormats || {}),
        ]),
      ).map(metricName => [
        metricName,
        columnFormats[metricName] || valueFormat,
        currencyFormats[metricName] || currencyFormat,
      ]),
    [columnFormats, currencyFormat, currencyFormats, valueFormat],
  );
  const hasCustomMetricFormatters = customFormatsArray.length > 0;
  const metricFormatters = useMemo(
    () =>
      hasCustomMetricFormatters
        ? {
            [METRIC_KEY]: Object.fromEntries(
              customFormatsArray.map(([metric, d3Format, currency]) => [
                metric,
                currency
                  ? new CurrencyFormatter({
                      currency,
                      d3Format,
                    })
                  : getNumberFormatter(d3Format),
              ]),
            ),
          }
        : undefined,
    [customFormatsArray, hasCustomMetricFormatters],
  );

  const metricNames = useMemo(
    () =>
      metrics.map((metric: string | AdhocMetric) =>
        typeof metric === 'string' ? metric : (metric.label as string),
      ),
    [metrics],
  );

  // Parse metric aggregation mapping
  const metricAggregationMap = useMemo(() => {
    if (!metricAggregationMapping) {
      return {};
    }
    try {
      const parsed =
        typeof metricAggregationMapping === 'string'
          ? JSON.parse(metricAggregationMapping)
          : metricAggregationMapping;
      return parsed || {};
    } catch {
      return {};
    }
  }, [metricAggregationMapping]);

  // Extract cumulative metric names
  // pivotMetrics and cumulativeMetrics can be:
  // - Old format: QueryFormMetric[] (for backward compatibility)
  // - New format: string[] (indices as strings that reference metrics array)
  const cumulativeMetricNames = useMemo(() => {
    if (!cumulativeMetrics || cumulativeMetrics.length === 0) {
      // If no metrics selected, return null to indicate all metrics should have cumulative columns
      return null;
    }
    // Check if it's the new format (array of string indices)
    const firstItem = cumulativeMetrics[0];
    const isNewFormat =
      typeof firstItem === 'string' && /^\d+$/.test(firstItem);

    if (isNewFormat) {
      // New format: convert indices to actual metrics, then extract names
      return cumulativeMetrics
        .map((idx: string) => {
          const index = parseInt(idx, 10);
          if (Number.isNaN(index) || index < 0 || index >= metrics.length) {
            return null;
          }
          const metric = metrics[index];
          return typeof metric === 'string' ? metric : (metric.label as string);
        })
        .filter((name): name is string => name !== null);
    }
    // Old format: extract names directly from QueryFormMetric array
    return cumulativeMetrics.map((metric: string | AdhocMetric) =>
      typeof metric === 'string' ? metric : (metric.label as string),
    );
  }, [cumulativeMetrics, metrics]);

  // Determine which metrics should be pivoted
  // If pivotMetrics is empty/undefined, all metrics should be pivoted (default behavior)
  // pivotMetrics can be:
  // - Old format: QueryFormMetric[] (for backward compatibility)
  // - New format: string[] (indices as strings that reference metrics array)
  const pivotMetricNames = useMemo(() => {
    if (!pivotMetrics || pivotMetrics.length === 0) {
      // Default: all metrics should be pivoted
      return metricNames;
    }
    // Check if it's the new format (array of string indices)
    const firstItem = pivotMetrics[0];
    const isNewFormat =
      typeof firstItem === 'string' && /^\d+$/.test(firstItem);

    if (isNewFormat) {
      // New format: convert indices to actual metrics, then extract names
      return pivotMetrics
        .map((idx: string) => {
          const index = parseInt(idx, 10);
          if (Number.isNaN(index) || index < 0 || index >= metrics.length) {
            return null;
          }
          const metric = metrics[index];
          return typeof metric === 'string' ? metric : (metric.label as string);
        })
        .filter((name): name is string => name !== null);
    }
    // Old format: extract names directly from QueryFormMetric array
    return pivotMetrics.map((metric: string | AdhocMetric) =>
      typeof metric === 'string' ? metric : (metric.label as string),
    );
  }, [pivotMetrics, metrics, metricNames]);

  // Separate metrics into pivoted and non-pivoted
  const pivotedMetricNames = useMemo(
    () => pivotMetricNames.filter(name => metricNames.includes(name)),
    [pivotMetricNames, metricNames],
  );
  // Note: Custom calculated columns are now calculated during rendering in TableRenderers.jsx
  // to have access to cumulative column values. We still pass the data through for reference.
  const dataWithCalculatedColumns = useMemo(() => data, [data]);

  // Use all metrics in their original order for sorting
  // This ensures the pivot table displays metrics in the same order as the Metrics section
  const allMetricNames = useMemo(() => metricNames, [metricNames]);

  // Unpivot all metrics (both pivoted and non-pivoted)
  // For non-pivoted metrics, we'll use a constant value for column dimensions
  // so they aggregate into single columns
  const groupbyColumnsLabels = useMemo(
    () => groupbyColumnsRaw.map(getColumnLabel),
    [groupbyColumnsRaw],
  );

  const unpivotedData = useMemo(() => {
    const result: Record<string, any>[] = [];

    // Create a set for quick lookup
    const pivotedMetricSet = new Set(pivotedMetricNames);

    dataWithCalculatedColumns.forEach(record => {
      // Process metrics in their original order to preserve the order
      metricNames.forEach((name: string) => {
        const value = record[name];
        if (value !== null && value !== undefined) {
          const isPivoted = pivotedMetricSet.has(name);

          if (isPivoted) {
            // Add pivoted metrics (normal unpivot)
            result.push({
              ...record,
              [METRIC_KEY]: name,
              value,
            });
          } else {
            // Add non-pivoted metrics with constant column dimension values
            // This ensures they aggregate into single columns
            const nonPivotedRecord: Record<string, any> = {
              ...Object.fromEntries(
                groupbyRowsRaw
                  .map(getColumnLabel)
                  .map(col => [col, record[col]]),
              ),
              [METRIC_KEY]: name,
              value,
            };
            // Set all column dimensions to empty string so they aggregate into single columns
            // Empty string ensures they don't split by column dimensions
            // The sorter will handle the metric order correctly
            groupbyColumnsLabels.forEach(col => {
              nonPivotedRecord[col] = '';
            });
            result.push(nonPivotedRecord);
          }
        }
      });
    });

    return result;
  }, [
    dataWithCalculatedColumns,
    metricNames,
    pivotedMetricNames,
    groupbyRowsRaw,
    groupbyColumnsLabels,
  ]);
  const groupbyRows = useMemo(
    () => groupbyRowsRaw.map(getColumnLabel),
    [groupbyRowsRaw],
  );
  const groupbyColumns = useMemo(
    () => groupbyColumnsRaw.map(getColumnLabel),
    [groupbyColumnsRaw],
  );

  const sorters = useMemo(
    () => ({
      [METRIC_KEY]: sortAs(allMetricNames),
    }),
    [allMetricNames],
  );

  const [rows, cols] = useMemo(() => {
    let [rows_, cols_] = transposePivot
      ? [groupbyColumns, groupbyRows]
      : [groupbyRows, groupbyColumns];

    if (metricsLayout === MetricsLayoutEnum.ROWS) {
      rows_ = combineMetric ? [...rows_, METRIC_KEY] : [METRIC_KEY, ...rows_];
    } else {
      cols_ = combineMetric ? [...cols_, METRIC_KEY] : [METRIC_KEY, ...cols_];
    }
    return [rows_, cols_];
  }, [
    combineMetric,
    groupbyColumns,
    groupbyRows,
    metricsLayout,
    transposePivot,
  ]);

  const handleChange = useCallback(
    (filters: SelectedFiltersType) => {
      const filterKeys = Object.keys(filters);
      const groupby = [...groupbyRowsRaw, ...groupbyColumnsRaw];
      setDataMask({
        extraFormData: {
          filters:
            filterKeys.length === 0
              ? undefined
              : filterKeys.map(key => {
                  const val = filters?.[key];
                  const col =
                    groupby.find(item => {
                      if (isPhysicalColumn(item)) {
                        return item === key;
                      }
                      if (isAdhocColumn(item)) {
                        return item.label === key;
                      }
                      return false;
                    }) ?? '';
                  if (val === null || val === undefined)
                    return {
                      col,
                      op: 'IS NULL',
                    };
                  return {
                    col,
                    op: 'IN',
                    val: val as (string | number | boolean)[],
                  };
                }),
        },
        filterState: {
          value:
            filters && Object.keys(filters).length
              ? Object.values(filters)
              : null,
          selectedFilters:
            filters && Object.keys(filters).length ? filters : null,
        },
      });
    },
    [groupbyColumnsRaw, groupbyRowsRaw, setDataMask],
  );

  const getCrossFilterDataMask = useCallback(
    (value: { [key: string]: string }) => {
      const isActiveFilterValue = (key: string, val: DataRecordValue) =>
        !!selectedFilters && selectedFilters[key]?.includes(val);

      if (!value) {
        return undefined;
      }

      const [key, val] = Object.entries(value)[0];
      let values = { ...selectedFilters };
      if (isActiveFilterValue(key, val)) {
        values = {};
      } else {
        values = { [key]: [val] };
      }

      const filterKeys = Object.keys(values);
      const groupby = [...groupbyRowsRaw, ...groupbyColumnsRaw];
      return {
        dataMask: {
          extraFormData: {
            filters:
              filterKeys.length === 0
                ? undefined
                : filterKeys.map(key => {
                    const val = values?.[key];
                    const col =
                      groupby.find(item => {
                        if (isPhysicalColumn(item)) {
                          return item === key;
                        }
                        if (isAdhocColumn(item)) {
                          return item.label === key;
                        }
                        return false;
                      }) ?? '';
                    if (val === null || val === undefined)
                      return {
                        col,
                        op: 'IS NULL' as const,
                      };
                    return {
                      col,
                      op: 'IN' as const,
                      val: val as (string | number | boolean)[],
                    };
                  }),
          },
          filterState: {
            value:
              values && Object.keys(values).length
                ? Object.values(values)
                : null,
            selectedFilters:
              values && Object.keys(values).length ? values : null,
          },
        },
        isCurrentValueSelected: isActiveFilterValue(key, val),
      };
    },
    [groupbyColumnsRaw, groupbyRowsRaw, selectedFilters],
  );

  const toggleFilter = useCallback(
    (
      e: MouseEvent,
      value: string,
      filters: FilterType,
      pivotData: Record<string, any>,
      isSubtotal: boolean,
      isGrandTotal: boolean,
    ) => {
      if (isSubtotal || isGrandTotal || !emitCrossFilters) {
        return;
      }

      // allow selecting text in a cell
      if (getSelectedText()) {
        return;
      }

      const isActiveFilterValue = (key: string, val: DataRecordValue) =>
        !!selectedFilters && selectedFilters[key]?.includes(val);

      const filtersCopy = { ...filters };
      delete filtersCopy[METRIC_KEY];

      const filtersEntries = Object.entries(filtersCopy);
      if (filtersEntries.length === 0) {
        return;
      }

      const [key, val] = filtersEntries[filtersEntries.length - 1];

      let updatedFilters = { ...(selectedFilters || {}) };
      // multi select
      // if (selectedFilters && isActiveFilterValue(key, val)) {
      //   updatedFilters[key] = selectedFilters[key].filter((x: DataRecordValue) => x !== val);
      // } else {
      //   updatedFilters[key] = [...(selectedFilters?.[key] || []), val];
      // }
      // single select
      if (selectedFilters && isActiveFilterValue(key, val)) {
        updatedFilters = {};
      } else {
        updatedFilters = {
          [key]: [val],
        };
      }
      if (
        Array.isArray(updatedFilters[key]) &&
        updatedFilters[key].length === 0
      ) {
        delete updatedFilters[key];
      }
      handleChange(updatedFilters);
    },
    [emitCrossFilters, selectedFilters, handleChange],
  );

  const tableOptions = useMemo(
    () => ({
      clickRowHeaderCallback: toggleFilter,
      clickColumnHeaderCallback: toggleFilter,
      colTotals,
      colSubTotals,
      rowTotals,
      rowSubTotals,
      totalNumericRows,
      frozenRowColumns,
      showCumulativeColumns,
      cumulativeMetrics: cumulativeMetricNames,
      cumulativeColumnNames,
      customCalculatedColumns,
      dataWithCalculatedColumns,
      evaluateFormula, // Pass the formula evaluator to TableRenderers
      defaultFormatter, // Pass the default formatter for custom calculated columns
      highlightHeaderCellsOnHover:
        emitCrossFilters ||
        isFeatureEnabled(FeatureFlag.DrillBy) ||
        isFeatureEnabled(FeatureFlag.DrillToDetail),
      highlightedHeaderCells: selectedFilters,
      omittedHighlightHeaderGroups: [METRIC_KEY],
      cellColorFormatters: { [METRIC_KEY]: metricColorFormatters },
      dateFormatters,
    }),
    [
      colTotals,
      colSubTotals,
      cumulativeColumnNames,
      customCalculatedColumns,
      dataWithCalculatedColumns,
      dateFormatters,
      defaultFormatter,
      emitCrossFilters,
      metricColorFormatters,
      rowTotals,
      rowSubTotals,
      totalNumericRows,
      frozenRowColumns,
      showCumulativeColumns,
      selectedFilters,
      toggleFilter,
    ],
  );

  const subtotalOptions = useMemo(
    () => ({
      colSubtotalDisplay: { displayOnTop: colSubtotalPosition },
      rowSubtotalDisplay: {
        displayOnTop: rowSubtotalPosition,
        levels: rowSubtotalLevels,
        displayColumns: rowSubtotalColumns,
      },
      arrowCollapsed: <StyledPlusSquareOutlined />,
      arrowExpanded: <StyledMinusSquareOutlined />,
    }),
    [
      colSubtotalPosition,
      rowSubtotalPosition,
      rowSubtotalLevels,
      rowSubtotalColumns,
    ],
  );

  const handleContextMenu = useCallback(
    (
      e: MouseEvent,
      colKey: (string | number | boolean)[] | undefined,
      rowKey: (string | number | boolean)[] | undefined,
      dataPoint: { [key: string]: string },
    ) => {
      if (onContextMenu) {
        e.preventDefault();
        e.stopPropagation();
        const drillToDetailFilters: BinaryQueryObjectFilterClause[] = [];
        if (colKey && colKey.length > 1) {
          colKey.forEach((val, i) => {
            const col = cols[i];
            const formatter = dateFormatters[col];
            const formattedVal = formatter?.(val as number) || String(val);
            if (i > 0) {
              drillToDetailFilters.push({
                col,
                op: '==',
                val,
                formattedVal,
                grain: formatter ? timeGrainSqla : undefined,
              });
            }
          });
        }
        if (rowKey) {
          rowKey.forEach((val, i) => {
            const col = rows[i];
            const formatter = dateFormatters[col];
            const formattedVal = formatter?.(val as number) || String(val);
            drillToDetailFilters.push({
              col,
              op: '==',
              val,
              formattedVal,
              grain: formatter ? timeGrainSqla : undefined,
            });
          });
        }
        onContextMenu(e.clientX, e.clientY, {
          drillToDetail: drillToDetailFilters,
          crossFilter: getCrossFilterDataMask(dataPoint),
          drillBy: dataPoint && {
            filters: [
              {
                col: Object.keys(dataPoint)[0],
                op: '==',
                val: Object.values(dataPoint)[0],
              },
            ],
            groupbyFieldName: rowKey ? 'groupbyRows' : 'groupbyColumns',
          },
        });
      }
    },
    [
      cols,
      dateFormatters,
      getCrossFilterDataMask,
      onContextMenu,
      rows,
      timeGrainSqla,
    ],
  );

  return (
    <Styles height={height} width={width} margin={theme.gridUnit * 4}>
      <PivotTableWrapper>
        <PivotTable
          data={unpivotedData}
          rows={rows}
          cols={cols}
          aggregatorsFactory={aggregatorsFactory}
          defaultFormatter={defaultFormatter}
          customFormatters={metricFormatters}
          aggregatorName={aggregateFunction}
          metricAggregationMap={metricAggregationMap}
          metricNames={metricNames}
          vals={vals}
          colOrder={colOrder}
          rowOrder={rowOrder}
          sorters={sorters}
          tableOptions={tableOptions}
          subtotalOptions={subtotalOptions}
          namesMapping={verboseMap}
          onContextMenu={handleContextMenu}
        />
      </PivotTableWrapper>
    </Styles>
  );
}
