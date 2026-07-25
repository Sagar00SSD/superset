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

import { Component } from 'react';
import { t } from '@superset-ui/core';
import PropTypes from 'prop-types';
import { PivotData, flatKey } from './utilities';
import { Styles } from './Styles';

// Minimum width for frozen row columns so header and body cells align (e.g. "Budget Item")
const FROZEN_ROW_COLUMN_MIN_WIDTH = 280;

const parseLabel = value => {
  if (typeof value === 'string') {
    if (value === 'metric') return t('metric');
    return value;
  }
  if (typeof value === 'number') {
    return value;
  }
  return String(value);
};

// Format number with suffix notation (K for thousand, M for million, etc.)
const formatNumberWithSuffix = value => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return String(value);
  }

  const absValue = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  if (absValue >= 1000000000) {
    // Billions
    return `${sign}${(absValue / 1000000000).toFixed(2)}B`;
  }
  if (absValue >= 1000000) {
    // Millions
    return `${sign}${(absValue / 1000000).toFixed(2)}M`;
  }
  if (absValue >= 1000) {
    // Thousands
    return `${sign}${(absValue / 1000).toFixed(2)}K`;
  }
  // Less than 1000, show with 2 decimal places
  return value.toFixed(2);
};

function displayHeaderCell(
  needToggle,
  ArrowIcon,
  onArrowClick,
  value,
  namesMapping,
) {
  const name = namesMapping[value] || value;
  return needToggle ? (
    <span className="toggle-wrapper">
      <span
        role="button"
        tabIndex="0"
        className="toggle"
        onClick={onArrowClick}
      >
        {ArrowIcon}
      </span>
      <span className="toggle-val">{parseLabel(name)}</span>
    </span>
  ) : (
    parseLabel(name)
  );
}

export class TableRenderer extends Component {
  constructor(props) {
    super(props);

    // We need state to record which entries are collapsed and which aren't.
    // This is an object with flat-keys indicating if the corresponding rows
    // should be collapsed.
    // cumulativeSelections: tracks the selected column value for each colKey's cumulative column
    this.state = {
      collapsedRows: {},
      collapsedCols: {},
      cumulativeSelections: {}, // { flatColKey: selectedColumnValue }
      cumulativeNames: {}, // { cumulativeKey: customName }
      editingCumulativeHeader: null, // cumulativeKey currently being edited
    };

    this.clickHeaderHandler = this.clickHeaderHandler.bind(this);
    this.clickHandler = this.clickHandler.bind(this);
    this.handleCumulativeChange = this.handleCumulativeChange.bind(this);
    this.handleCumulativeNameChange =
      this.handleCumulativeNameChange.bind(this);
    this.handleCumulativeHeaderClick =
      this.handleCumulativeHeaderClick.bind(this);
    this.handleCumulativeNameKeyDown =
      this.handleCumulativeNameKeyDown.bind(this);

    // Initialize cumulative names from props
    try {
      const savedNames = props.tableOptions?.cumulativeColumnNames || '{}';
      this.state.cumulativeNames = JSON.parse(savedNames);
    } catch (e) {
      // If parsing fails, keep empty object
      this.state.cumulativeNames = {};
    }
  }

  componentDidMount() {
    // Try to load cumulative names from localStorage as fallback
    if (
      this.props.tableOptions?.chartId &&
      Object.keys(this.state.cumulativeNames).length === 0
    ) {
      try {
        const savedNames = localStorage.getItem(
          `cumulativeNames_${this.props.tableOptions.chartId}`,
        );
        if (savedNames) {
          this.setState({ cumulativeNames: JSON.parse(savedNames) });
        }
      } catch (e) {
        // Ignore localStorage errors
      }
    }
  }

  componentDidUpdate(prevProps, prevState) {
    // Save cumulative names to localStorage when they change
    // This provides persistence even without form data update
    if (
      JSON.stringify(prevState.cumulativeNames) !==
      JSON.stringify(this.state.cumulativeNames)
    ) {
      const namesJson = JSON.stringify(this.state.cumulativeNames);
      // Store in localStorage for the current chart
      if (this.props.tableOptions?.chartId) {
        localStorage.setItem(
          `cumulativeNames_${this.props.tableOptions.chartId}`,
          namesJson,
        );
      }
    }
  }

  getBasePivotSettings() {
    // One-time extraction of pivot settings that we'll use throughout the render.

    const { props } = this;
    const colAttrs = props.cols;
    const rowAttrs = props.rows;

    const tableOptions = {
      rowTotals: true,
      colTotals: true,
      ...props.tableOptions,
    };
    const rowTotals = tableOptions.rowTotals || colAttrs.length === 0;
    const colTotals = tableOptions.colTotals || rowAttrs.length === 0;

    const namesMapping = props.namesMapping || {};
    const subtotalOptions = {
      arrowCollapsed: '\u25B2',
      arrowExpanded: '\u25BC',
      ...props.subtotalOptions,
    };

    const colSubtotalDisplay = {
      displayOnTop: false,
      enabled: tableOptions.colSubTotals,
      hideOnExpand: false,
      ...subtotalOptions.colSubtotalDisplay,
    };

    const rowSubtotalDisplay = {
      displayOnTop: false,
      enabled: tableOptions.rowSubTotals,
      hideOnExpand: false,
      ...subtotalOptions.rowSubtotalDisplay,
    };

    const pivotData = new PivotData(props, {
      rowEnabled: rowSubtotalDisplay.enabled,
      colEnabled: colSubtotalDisplay.enabled,
      rowPartialOnTop: rowSubtotalDisplay.displayOnTop,
      colPartialOnTop: colSubtotalDisplay.displayOnTop,
      rowSubtotalLevels: rowSubtotalDisplay.levels || [],
    });
    const rowKeys = pivotData.getRowKeys();
    const colKeys = pivotData.getColKeys();

    // Also pre-calculate all the callbacks for cells, etc... This is nice to have to
    // avoid re-calculations of the call-backs on cell expansions, etc...
    const cellCallbacks = {};
    const rowTotalCallbacks = {};
    const colTotalCallbacks = {};
    let grandTotalCallback = null;
    if (tableOptions.clickCallback) {
      rowKeys.forEach(rowKey => {
        const flatRowKey = flatKey(rowKey);
        if (!(flatRowKey in cellCallbacks)) {
          cellCallbacks[flatRowKey] = {};
        }
        colKeys.forEach(colKey => {
          cellCallbacks[flatRowKey][flatKey(colKey)] = this.clickHandler(
            pivotData,
            rowKey,
            colKey,
          );
        });
      });

      // Add in totals as well.
      if (rowTotals) {
        rowKeys.forEach(rowKey => {
          rowTotalCallbacks[flatKey(rowKey)] = this.clickHandler(
            pivotData,
            rowKey,
            [],
          );
        });
      }
      if (colTotals) {
        colKeys.forEach(colKey => {
          colTotalCallbacks[flatKey(colKey)] = this.clickHandler(
            pivotData,
            [],
            colKey,
          );
        });
      }
      if (rowTotals && colTotals) {
        grandTotalCallback = this.clickHandler(pivotData, [], []);
      }
    }

    return {
      pivotData,
      colAttrs,
      rowAttrs,
      colKeys,
      rowKeys,
      rowTotals,
      colTotals,
      arrowCollapsed: subtotalOptions.arrowCollapsed,
      arrowExpanded: subtotalOptions.arrowExpanded,
      colSubtotalDisplay,
      rowSubtotalDisplay,
      cellCallbacks,
      rowTotalCallbacks,
      colTotalCallbacks,
      grandTotalCallback,
      namesMapping,
    };
  }

  clickHandler(pivotData, rowValues, colValues) {
    const colAttrs = this.props.cols;
    const rowAttrs = this.props.rows;
    const value = pivotData.getAggregator(rowValues, colValues).value();
    const filters = {};
    const colLimit = Math.min(colAttrs.length, colValues.length);
    for (let i = 0; i < colLimit; i += 1) {
      const attr = colAttrs[i];
      if (colValues[i] !== null) {
        filters[attr] = colValues[i];
      }
    }
    const rowLimit = Math.min(rowAttrs.length, rowValues.length);
    for (let i = 0; i < rowLimit; i += 1) {
      const attr = rowAttrs[i];
      if (rowValues[i] !== null) {
        filters[attr] = rowValues[i];
      }
    }
    return e =>
      this.props.tableOptions.clickCallback(e, value, filters, pivotData);
  }

  handleCumulativeChange(flatColKey, selectedValue) {
    this.setState(prevState => ({
      cumulativeSelections: {
        ...prevState.cumulativeSelections,
        [flatColKey]: selectedValue,
      },
    }));
  }

  handleCumulativeHeaderClick(cumulativeKey) {
    // Initialize with default value if not set
    this.setState(prevState => {
      const currentName = prevState.cumulativeNames[cumulativeKey];
      if (!currentName) {
        return {
          editingCumulativeHeader: cumulativeKey,
          cumulativeNames: {
            ...prevState.cumulativeNames,
            [cumulativeKey]: 'Cumulative',
          },
        };
      }
      return { editingCumulativeHeader: cumulativeKey };
    });
  }

  handleCumulativeNameChange(cumulativeKey, newName) {
    this.setState(prevState => ({
      cumulativeNames: {
        ...prevState.cumulativeNames,
        [cumulativeKey]: newName,
      },
    }));
  }

  handleCumulativeNameBlur() {
    this.setState({ editingCumulativeHeader: null });
  }

  handleCumulativeNameKeyDown(e, cumulativeKey) {
    if (e.key === 'Enter') {
      this.setState({ editingCumulativeHeader: null });
    } else if (e.key === 'Escape') {
      // Revert to default name
      this.setState(prevState => {
        const newNames = { ...prevState.cumulativeNames };
        delete newNames[cumulativeKey];
        return {
          cumulativeNames: newNames,
          editingCumulativeHeader: null,
        };
      });
    }
  }

  // Extract ordered column values from colKeys
  // Returns month values when colAttrs has 'Metric' + actual column attribute (e.g., month_year)
  // Or returns column values when colAttrs has just one attribute
  extractColumnValues(colKeys, colAttrs, forMetric = null) {
    // Case 1: Multiple metrics (colAttrs = ['Metric', 'month_year'])
    // Extract month values for a specific metric
    if (colAttrs.length === 2 && colAttrs[0] === 'Metric') {
      const columnValues = [];
      const seen = new Set();

      colKeys.forEach(colKey => {
        if (colKey.length >= 2) {
          const metricName = colKey[0];
          const monthValue = colKey[1];

          // If forMetric is specified, only extract values for that metric
          if (forMetric === null || metricName === forMetric) {
            if (!seen.has(monthValue)) {
              seen.add(monthValue);
              columnValues.push(monthValue);
            }
          }
        }
      });

      return columnValues;
    }

    // Case 2: Single column attribute (colAttrs = ['month_year'])
    if (colAttrs.length === 1) {
      const columnValues = [];
      const seen = new Set();

      colKeys.forEach(colKey => {
        if (colKey.length > 0) {
          const value = colKey[0];
          if (!seen.has(value)) {
            seen.add(value);
            columnValues.push(value);
          }
        }
      });

      return columnValues;
    }

    // Case 3: More complex structure - not supported
    return [];
  }

  // Get unique metrics from colKeys
  getMetrics(colKeys, colAttrs) {
    if (colAttrs.length === 2 && colAttrs[0] === 'Metric') {
      const metrics = [];
      const seen = new Set();

      colKeys.forEach(colKey => {
        if (colKey.length >= 1) {
          const metricName = colKey[0];
          if (!seen.has(metricName)) {
            seen.add(metricName);
            metrics.push(metricName);
          }
        }
      });

      return metrics;
    }
    return [];
  }

  // Calculate cumulative sum from first column to selected column
  calculateCumulative(
    rowKey,
    metricName,
    selectedColumnValue,
    columnValues,
    pivotData,
    colAttrs,
  ) {
    // Find the index of the selected column value
    const selectedIndex = columnValues.indexOf(selectedColumnValue);
    if (selectedIndex === -1) {
      return 0;
    }

    // Sum all values from first column to selected column
    let sum = 0;
    for (let i = 0; i <= selectedIndex; i += 1) {
      let targetColKey;

      // Handle different colKey structures
      if (colAttrs.length === 2 && colAttrs[0] === 'Metric') {
        // Multiple metrics case: colKey = [metricName, monthValue]
        targetColKey = [metricName, columnValues[i]];
      } else if (colAttrs.length === 1) {
        // Single column attribute case: colKey = [columnValue]
        targetColKey = [columnValues[i]];
      } else {
        continue;
      }

      const agg = pivotData.getAggregator(rowKey, targetColKey);
      const value = agg.value();
      if (typeof value === 'number' && !Number.isNaN(value)) {
        sum += value;
      }
    }

    return sum;
  }

  /**
   * Build an enriched record with aggregated values for all column types.
   * This unified method ensures all column types (regular metrics, non-pivoted metrics,
   * cumulative columns, and calculated columns) follow the same aggregation rules
   * for subtotals and totals.
   *
   * @param {Array} rowKey - The row key (can be partial for subtotals or empty for totals)
   * @param {Array} colKey - The column key (can be empty for row totals)
   * @param {Object} pivotData - The pivot data object
   * @param {Array} rowAttrs - Row attribute names
   * @param {Array} colAttrs - Column attribute names
   * @param {Array} visibleColKeys - All visible column keys
   * @param {Array} colKeys - All column keys
   * @param {Array} dataWithCalculatedColumns - Original data with calculated columns
   * @param {Object} options - Additional options
   * @returns {Object} Enriched record with all metric values
   */
  buildEnrichedRecord(
    rowKey,
    colKey,
    pivotData,
    rowAttrs,
    colAttrs,
    visibleColKeys,
    colKeys,
    dataWithCalculatedColumns,
    options = {},
  ) {
    const {
      showCumulativeColumns = false,
      cumulativeMetrics = null,
      cumulativeColumnNames = '{}',
      metrics = [],
    } = options;

    const enrichedRecord = {};
    // Track which metrics were aggregated in Step 1 to avoid double-aggregation in Step 3
    const metricsAggregatedInStep1 = new Set();

    // Step 1: Aggregate all regular metrics (both pivoted and non-pivoted)
    // Non-pivoted metrics have empty strings for all column dimensions
    visibleColKeys.forEach(visibleColKey => {
      const agg = pivotData.getAggregator(rowKey, visibleColKey);
      const aggValue = agg.value();

      // Determine the metric name
      let metricName = '';
      if (colAttrs.length >= 1 && colAttrs[0] === 'Metric') {
        metricName = visibleColKey[0] || '';
      } else if (colAttrs.length === 0) {
        // No column attributes - single metric
        metricName = metrics[0] || '';
      }

      // Store the aggregated value
      if (metricName) {
        // For non-pivoted metrics, use just the metric name
        // For pivoted metrics, also store with just metric name (for calculated columns)
        // The metric name should match what's used in calculated column formulas
        enrichedRecord[metricName] = aggValue;
        metricsAggregatedInStep1.add(metricName);
      }
    });

    // Step 2: Calculate cumulative values for all metrics
    if (showCumulativeColumns && metrics.length > 0) {
      // Parse cumulative column names mapping
      let cumulativeNamesMap = {};
      try {
        cumulativeNamesMap =
          typeof cumulativeColumnNames === 'string'
            ? JSON.parse(cumulativeColumnNames)
            : cumulativeColumnNames;
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('Failed to parse cumulativeColumnNames:', e);
      }

      // Create a set for quick lookup if cumulativeMetrics is specified
      const cumulativeMetricsSet =
        cumulativeMetrics && Array.isArray(cumulativeMetrics)
          ? new Set(cumulativeMetrics)
          : null;

      metrics.forEach(metricName => {
        // Check if this metric should have cumulative columns
        if (
          cumulativeMetricsSet !== null &&
          !cumulativeMetricsSet.has(metricName)
        ) {
          return;
        }

        const cumulativeKey = `cumulative_${metricName}`;
        const columnValues = this.extractColumnValues(
          colKeys,
          colAttrs,
          metricName,
        );

        if (columnValues.length > 0) {
          const selectedValue =
            this.state.cumulativeSelections[cumulativeKey] ||
            columnValues[columnValues.length - 1];

          const cumulativeSum = this.calculateCumulative(
            rowKey,
            metricName,
            selectedValue,
            columnValues,
            pivotData,
            colAttrs,
          );

          // Map cumulative value using display name if available
          const displayName =
            cumulativeNamesMap[cumulativeKey] || cumulativeKey;
          enrichedRecord[displayName] = cumulativeSum;
          enrichedRecord[cumulativeKey] = cumulativeSum;
        }
      });
    }

    // Step 3: For subtotal/total rows, aggregate values from original data
    // This ensures calculated columns work correctly with aggregated data
    // For subtotals, we need to aggregate metrics using their verbose names (as used in formulas)
    // rather than internal names from Step 1
    const isSubtotalOrTotal =
      rowKey.length < rowAttrs.length || rowKey.length === 0;

    if (isSubtotalOrTotal && dataWithCalculatedColumns) {
      // Find all records that match the partial/empty rowKey
      const matchingRecords = dataWithCalculatedColumns.filter(record => {
        // For empty rowKey (totals), match all records
        if (rowKey.length === 0) {
          return true;
        }
        // For partial rowKey (subtotals), match records with matching prefix
        return rowKey.every((keyVal, idx) => {
          const attr = rowAttrs[idx];
          return String(record[attr]) === String(keyVal);
        });
      });

      // Aggregate numeric values from matching records using their verbose names
      // This ensures metric names match what's used in formulas (e.g., "YTD Budget", "Total Expense")
      // IMPORTANT: We should NOT aggregate metrics that were already aggregated in Step 1,
      // as that would cause double-aggregation. Instead, we use Step 1's values and map them
      // to verbose names if needed.
      const seenRecords = new Set();
      matchingRecords.forEach(record => {
        // Create unique key to avoid double-counting
        const recordKey = rowAttrs.map(attr => record[attr]).join('|');
        if (!seenRecords.has(recordKey)) {
          seenRecords.add(recordKey);
          Object.keys(record).forEach(key => {
            // Skip cumulative columns - they're calculated separately
            // Skip row/column attributes - they're handled by pivotData
            // Skip the 'Metric' key - it's a dimension, not a value
            // Skip metrics that were already aggregated in Step 1 - use Step 1's values instead
            if (
              !key.startsWith('cumulative_') &&
              !rowAttrs.includes(key) &&
              !colAttrs.includes(key) &&
              key !== 'Metric' &&
              !metricsAggregatedInStep1.has(key) // Don't double-aggregate metrics from Step 1
            ) {
              const value = record[key];
              if (typeof value === 'number' && !Number.isNaN(value)) {
                // Aggregate numeric values (non-metric fields)
                enrichedRecord[key] = (enrichedRecord[key] || 0) + value;
              } else if (enrichedRecord[key] === undefined) {
                // For non-numeric values, use the first value encountered
                enrichedRecord[key] = value;
              }
            }
          });
        }
      });

      // Step 1's aggregated metric values are already in enrichedRecord with their correct names.
      // These values are correctly aggregated by pivotData.getAggregator(), so we use them
      // for calculated column formulas. The formulas will find these values by their metric names.
    } else if (dataWithCalculatedColumns && rowKey.length === rowAttrs.length) {
      // For regular rows, use the single matching record
      const matchingRecord = dataWithCalculatedColumns.find(record =>
        rowAttrs.every((attr, idx) => {
          const recordValue = record[attr];
          const rowKeyValue = rowKey[idx];
          return String(recordValue) === String(rowKeyValue);
        }),
      );
      if (matchingRecord) {
        // For regular rows, use all values from the record
        // This ensures metric names match what's in formulas
        Object.assign(enrichedRecord, matchingRecord);
      }
    }

    return enrichedRecord;
  }

  clickHeaderHandler(
    pivotData,
    values,
    attrs,
    attrIdx,
    callback,
    isSubtotal = false,
    isGrandTotal = false,
  ) {
    const filters = {};
    for (let i = 0; i <= attrIdx; i += 1) {
      const attr = attrs[i];
      filters[attr] = values[i];
    }
    return e =>
      callback(
        e,
        values[attrIdx],
        filters,
        pivotData,
        isSubtotal,
        isGrandTotal,
      );
  }

  collapseAttr(rowOrCol, attrIdx, allKeys) {
    return e => {
      // Collapse an entire attribute.
      e.stopPropagation();
      const keyLen = attrIdx + 1;
      const collapsed = allKeys.filter(k => k.length === keyLen).map(flatKey);

      const updates = {};
      collapsed.forEach(k => {
        updates[k] = true;
      });

      if (rowOrCol) {
        this.setState(state => ({
          collapsedRows: { ...state.collapsedRows, ...updates },
        }));
      } else {
        this.setState(state => ({
          collapsedCols: { ...state.collapsedCols, ...updates },
        }));
      }
    };
  }

  expandAttr(rowOrCol, attrIdx, allKeys) {
    return e => {
      // Expand an entire attribute. This implicitly implies expanding all of the
      // parents as well. It's a bit inefficient but ah well...
      e.stopPropagation();
      const updates = {};
      allKeys.forEach(k => {
        for (let i = 0; i <= attrIdx; i += 1) {
          updates[flatKey(k.slice(0, i + 1))] = false;
        }
      });

      if (rowOrCol) {
        this.setState(state => ({
          collapsedRows: { ...state.collapsedRows, ...updates },
        }));
      } else {
        this.setState(state => ({
          collapsedCols: { ...state.collapsedCols, ...updates },
        }));
      }
    };
  }

  toggleRowKey(flatRowKey) {
    return e => {
      e.stopPropagation();
      this.setState(state => ({
        collapsedRows: {
          ...state.collapsedRows,
          [flatRowKey]: !state.collapsedRows[flatRowKey],
        },
      }));
    };
  }

  toggleColKey(flatColKey) {
    return e => {
      e.stopPropagation();
      this.setState(state => ({
        collapsedCols: {
          ...state.collapsedCols,
          [flatColKey]: !state.collapsedCols[flatColKey],
        },
      }));
    };
  }

  calcAttrSpans(attrArr, numAttrs) {
    // Given an array of attribute values (i.e. each element is another array with
    // the value at every level), compute the spans for every attribute value at
    // every level. The return value is a nested array of the same shape. It has
    // -1's for repeated values and the span number otherwise.

    const spans = [];
    // Index of the last new value
    const li = Array(numAttrs).map(() => 0);
    let lv = Array(numAttrs).map(() => null);
    for (let i = 0; i < attrArr.length; i += 1) {
      // Keep increasing span values as long as the last keys are the same. For
      // the rest, record spans of 1. Update the indices too.
      const cv = attrArr[i];
      const ent = [];
      let depth = 0;
      const limit = Math.min(lv.length, cv.length);
      while (depth < limit && lv[depth] === cv[depth]) {
        ent.push(-1);
        spans[li[depth]][depth] += 1;
        depth += 1;
      }
      while (depth < cv.length) {
        li[depth] = i;
        ent.push(1);
        depth += 1;
      }
      spans.push(ent);
      lv = cv;
    }
    return spans;
  }

  renderColHeaderRow(attrName, attrIdx, pivotSettings) {
    // Render a single row in the column header at the top of the pivot table.

    const {
      rowAttrs,
      colAttrs,
      colKeys,
      visibleColKeys,
      colAttrSpans,
      rowTotals,
      arrowExpanded,
      arrowCollapsed,
      colSubtotalDisplay,
      maxColVisible,
      pivotData,
      namesMapping,
    } = pivotSettings;
    const {
      highlightHeaderCellsOnHover,
      omittedHighlightHeaderGroups = [],
      highlightedHeaderCells,
      dateFormatters,
    } = this.props.tableOptions;

    // Re-evaluate usage of attrIdx: it is used in multiple places within this function.
    // So the previous lint error was a false positive.
    const showCumulativeColumns =
      this.props.tableOptions?.showCumulativeColumns === true;
    const cumulativeMetrics = this.props.tableOptions?.cumulativeMetrics;
    // Create a set for quick lookup if cumulativeMetrics is specified
    const cumulativeMetricsSet =
      cumulativeMetrics && Array.isArray(cumulativeMetrics)
        ? new Set(cumulativeMetrics)
        : null;

    const frozenRowColumns = this.props.tableOptions?.frozenRowColumns || [];
    const spaceCell =
      attrIdx === 0 && rowAttrs.length !== 0
        ? rowAttrs.map((r, rIdx) => {
            const isFrozenAttr = frozenRowColumns.includes(r);
            let leftOffset = 0;
            if (isFrozenAttr) {
              for (let k = 0; k < rIdx; k += 1) {
                if (frozenRowColumns.includes(rowAttrs[k])) {
                  leftOffset += FROZEN_ROW_COLUMN_MIN_WIDTH;
                }
              }
            }
            const label = namesMapping?.[r] || r;
            return (
              <th
                key={`space-${rIdx}`}
                rowSpan={colAttrs.length + 1}
                className="pvtAxisLabel"
                style={
                  isFrozenAttr
                    ? {
                        position: 'sticky',
                        top: 0,
                        left: leftOffset,
                        zIndex: 4,
                        /* eslint-disable-next-line theme-colors/no-literal-colors */
                        backgroundColor: '#fff',
                        verticalAlign: 'bottom',
                        minWidth: FROZEN_ROW_COLUMN_MIN_WIDTH,
                      }
                    : { verticalAlign: 'bottom' }
                }
              >
                {label}
              </th>
            );
          })
        : null;

    const needToggle =
      colSubtotalDisplay.enabled && attrIdx !== colAttrs.length - 1;
    let arrowClickHandle = null;
    let subArrow = null;
    if (needToggle) {
      arrowClickHandle =
        attrIdx + 1 < maxColVisible
          ? this.collapseAttr(false, attrIdx, colKeys)
          : this.expandAttr(false, attrIdx, colKeys);
      subArrow = attrIdx + 1 < maxColVisible ? arrowExpanded : arrowCollapsed;
    }
    const attrNameCell = (
      <th key="label" className="pvtAxisLabel">
        {displayHeaderCell(
          needToggle,
          subArrow,
          arrowClickHandle,
          attrName,
          namesMapping,
        )}
      </th>
    );

    const attrValueCells = [];
    const rowIncrSpan = rowAttrs.length !== 0 ? 1 : 0;
    const metrics = this.getMetrics(colKeys, colAttrs);

    // Iterate through columns. Jump over duplicate values.
    let i = 0;
    while (i < visibleColKeys.length) {
      let handleContextMenu;
      const colKey = visibleColKeys[i];
      const colSpan = attrIdx < colKey.length ? colAttrSpans[i][attrIdx] : 1;
      let colLabelClass = 'pvtColLabel';
      if (attrIdx < colKey.length) {
        if (!omittedHighlightHeaderGroups.includes(colAttrs[attrIdx])) {
          if (highlightHeaderCellsOnHover) {
            colLabelClass += ' hoverable';
          }
          handleContextMenu = e =>
            this.props.onContextMenu(e, colKey, undefined, {
              [attrName]: colKey[attrIdx],
            });
        }
        if (
          highlightedHeaderCells &&
          Array.isArray(highlightedHeaderCells[colAttrs[attrIdx]]) &&
          highlightedHeaderCells[colAttrs[attrIdx]].includes(colKey[attrIdx])
        ) {
          colLabelClass += ' active';
        }

        const rowSpan = 1 + (attrIdx === colAttrs.length - 1 ? rowIncrSpan : 0);
        const flatColKey = flatKey(colKey.slice(0, attrIdx + 1));
        const onArrowClick = needToggle ? this.toggleColKey(flatColKey) : null;

        const headerCellFormattedValue =
          dateFormatters &&
          dateFormatters[attrName] &&
          typeof dateFormatters[attrName] === 'function'
            ? dateFormatters[attrName](colKey[attrIdx])
            : colKey[attrIdx];
        attrValueCells.push(
          <th
            className={colLabelClass}
            key={`colKey-${flatColKey}`}
            colSpan={colSpan}
            rowSpan={rowSpan}
            role="columnheader button"
            onClick={this.clickHeaderHandler(
              pivotData,
              colKey,
              this.props.cols,
              attrIdx,
              this.props.tableOptions.clickColumnHeaderCallback,
            )}
            onContextMenu={handleContextMenu}
          >
            {displayHeaderCell(
              needToggle,
              this.state.collapsedCols[flatColKey]
                ? arrowCollapsed
                : arrowExpanded,
              onArrowClick,
              headerCellFormattedValue,
              namesMapping,
            )}
          </th>,
        );
      } else if (attrIdx === colKey.length) {
        const rowSpan = colAttrs.length - colKey.length + rowIncrSpan;
        attrValueCells.push(
          <th
            className={`${colLabelClass} pvtSubtotalLabel`}
            key={`colKeyBuffer-${flatKey(colKey)}`}
            colSpan={colSpan}
            rowSpan={rowSpan}
            role="columnheader button"
            onClick={this.clickHeaderHandler(
              pivotData,
              colKey,
              this.props.cols,
              attrIdx,
              this.props.tableOptions.clickColumnHeaderCallback,
              true,
            )}
          >
            {t('Subtotal')}
          </th>,
        );
      }

      // Check if we should add a cumulative column after this metric's columns
      if (
        metrics.length > 0 &&
        attrIdx === 0 &&
        i + colSpan < visibleColKeys.length
      ) {
        const currentMetric = colKey[0];
        const nextColKey = visibleColKeys[i + colSpan];
        const nextMetric = nextColKey[0];

        // If the next column is a different metric, insert cumulative column here
        // Only show cumulative column if the metric is in cumulativeMetrics list (or if cumulativeMetrics is null/empty, show for all)
        const shouldShowCumulative =
          showCumulativeColumns &&
          currentMetric !== nextMetric &&
          (cumulativeMetricsSet === null ||
            cumulativeMetricsSet.has(currentMetric));
        if (shouldShowCumulative) {
          const columnValues = this.extractColumnValues(
            colKeys,
            colAttrs,
            currentMetric,
          );

          if (columnValues.length > 0) {
            const cumulativeKey = `cumulative_${currentMetric}`;
            const selectedValue =
              this.state.cumulativeSelections[cumulativeKey] ||
              columnValues[columnValues.length - 1];
            const rowSpan = colAttrs.length + rowIncrSpan;

            attrValueCells.push(
              <th
                className="pvtColLabel pvtCumulativeHeader"
                key={`cumulativeHeader-${currentMetric}`}
                colSpan={1}
                rowSpan={rowSpan}
                role="columnheader"
                style={{
                  /* eslint-disable-next-line theme-colors/no-literal-colors */
                  backgroundColor: '#f0f0f0',
                  fontWeight: 'bold',
                  minWidth: '150px',
                  width: '150px',
                }}
              >
                <div>
                  {this.state.editingCumulativeHeader === cumulativeKey ? (
                    <input
                      type="text"
                      value={
                        this.state.cumulativeNames[cumulativeKey] ||
                        t('Cumulative')
                      }
                      onChange={e =>
                        this.handleCumulativeNameChange(
                          cumulativeKey,
                          e.target.value,
                        )
                      }
                      onBlur={this.handleCumulativeNameBlur}
                      onKeyDown={e =>
                        this.handleCumulativeNameKeyDown(e, cumulativeKey)
                      }
                      /* eslint-disable-next-line jsx-a11y/no-autofocus */
                      autoFocus
                      style={{
                        fontSize: '13px',
                        fontWeight: 'bold',
                        width: '100%',
                        /* eslint-disable-next-line theme-colors/no-literal-colors */
                        border: '1px solid #ccc',
                        padding: '2px',
                      }}
                    />
                  ) : (
                    <span
                      onClick={() =>
                        this.handleCumulativeHeaderClick(cumulativeKey)
                      }
                      onKeyPress={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          this.handleCumulativeHeaderClick(cumulativeKey);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      style={{
                        cursor: 'pointer',
                        textDecoration: 'underline dotted',
                      }}
                      title={t('Click to rename')}
                    >
                      {this.state.cumulativeNames[cumulativeKey] ||
                        t('Cumulative')}
                    </span>
                  )}
                  <br />
                  <select
                    value={selectedValue}
                    onChange={e =>
                      this.handleCumulativeChange(cumulativeKey, e.target.value)
                    }
                    style={{
                      fontSize: '11px',
                      marginTop: '4px',
                      width: '95%',
                      maxWidth: '140px',
                    }}
                  >
                    {columnValues.map(value => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
              </th>,
            );
          }
        }
      }

      // The next colSpan columns will have the same value anyway...
      i += colSpan;
    }

    // Add cumulative column for the last metric
    if (
      showCumulativeColumns &&
      metrics.length > 0 &&
      attrIdx === 0 &&
      visibleColKeys.length > 0
    ) {
      const lastColKey = visibleColKeys[visibleColKeys.length - 1];
      const lastMetric = lastColKey[0];
      const columnValues = this.extractColumnValues(
        colKeys,
        colAttrs,
        lastMetric,
      );

      if (columnValues.length > 0) {
        const cumulativeKey = `cumulative_${lastMetric}`;
        const selectedValue =
          this.state.cumulativeSelections[cumulativeKey] ||
          columnValues[columnValues.length - 1];
        const rowSpan = colAttrs.length + rowIncrSpan;

        attrValueCells.push(
          <th
            className="pvtColLabel pvtCumulativeHeader"
            key={`cumulativeHeader-${lastMetric}`}
            colSpan={1}
            rowSpan={rowSpan}
            role="columnheader"
            style={{
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#f0f0f0',
              fontWeight: 'bold',
              minWidth: '150px',
              width: '150px',
            }}
          >
            <div>
              {this.state.editingCumulativeHeader === cumulativeKey ? (
                <input
                  type="text"
                  value={
                    this.state.cumulativeNames[cumulativeKey] || t('Cumulative')
                  }
                  onChange={e =>
                    this.handleCumulativeNameChange(
                      cumulativeKey,
                      e.target.value,
                    )
                  }
                  onBlur={this.handleCumulativeNameBlur}
                  onKeyDown={e =>
                    this.handleCumulativeNameKeyDown(e, cumulativeKey)
                  }
                  /* eslint-disable-next-line jsx-a11y/no-autofocus */
                  autoFocus
                  style={{
                    fontSize: '13px',
                    fontWeight: 'bold',
                    width: '100%',
                    /* eslint-disable-next-line theme-colors/no-literal-colors */
                    border: '1px solid #ccc',
                    padding: '2px',
                  }}
                />
              ) : (
                <span
                  onClick={() =>
                    this.handleCumulativeHeaderClick(cumulativeKey)
                  }
                  onKeyPress={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      this.handleCumulativeHeaderClick(cumulativeKey);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  style={{
                    cursor: 'pointer',
                    textDecoration: 'underline dotted',
                  }}
                  title={t('Click to rename')}
                >
                  {this.state.cumulativeNames[cumulativeKey] || t('Cumulative')}
                </span>
              )}
              <br />
              <select
                value={selectedValue}
                onChange={e =>
                  this.handleCumulativeChange(cumulativeKey, e.target.value)
                }
                style={{
                  fontSize: '11px',
                  marginTop: '4px',
                  width: '95%',
                  maxWidth: '140px',
                }}
              >
                {columnValues.map(value => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          </th>,
        );
      }
    }

    // Handle single column attribute case (no metrics)
    if (
      showCumulativeColumns &&
      colAttrs.length === 1 &&
      attrIdx === 0 &&
      visibleColKeys.length > 0
    ) {
      const columnValues = this.extractColumnValues(colKeys, colAttrs);

      if (columnValues.length > 0) {
        const cumulativeKey = 'cumulative';
        const selectedValue =
          this.state.cumulativeSelections[cumulativeKey] ||
          columnValues[columnValues.length - 1];

        const cumulativeSum = this.calculateCumulative(
          [], // Empty rowKey for totals
          null,
          selectedValue,
          columnValues,
          pivotData,
          colAttrs,
        );

        // Use the aggregator's format function for consistent formatting
        const dummyAgg = pivotData.getAggregator([], [columnValues[0]]);

        // Check if this is a subtotal row
        // const isSubtotalRowForCumulative = rowAttrs.length < colAttrs.length;

        // Format the cumulative sum - handle large numbers properly
        let formattedValue;
        try {
          // Try to use the aggregator's formatter
          formattedValue = dummyAgg.format(cumulativeSum);
          // If result contains scientific notation, format manually
          if (formattedValue.includes('e+') || formattedValue.includes('e-')) {
            formattedValue = cumulativeSum.toLocaleString('en-US', {
              maximumFractionDigits: 2,
              minimumFractionDigits: 0,
            });
          }
        } catch (e) {
          formattedValue = cumulativeSum.toLocaleString('en-US', {
            maximumFractionDigits: 2,
            minimumFractionDigits: 0,
          });
        }

        attrValueCells.push(
          <th
            className="pvtColLabel pvtCumulativeHeader"
            key="cumulativeHeader"
            colSpan={1}
            rowSpan={colAttrs.length + rowIncrSpan}
            role="columnheader"
            style={{
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#f0f0f0',
              fontWeight: 'bold',
              minWidth: '150px',
              width: '150px',
            }}
          >
            <div>
              {this.state.editingCumulativeHeader === cumulativeKey ? (
                <input
                  type="text"
                  value={
                    this.state.cumulativeNames[cumulativeKey] || t('Cumulative')
                  }
                  onChange={e =>
                    this.handleCumulativeNameChange(
                      cumulativeKey,
                      e.target.value,
                    )
                  }
                  onBlur={this.handleCumulativeNameBlur}
                  onKeyDown={e =>
                    this.handleCumulativeNameKeyDown(e, cumulativeKey)
                  }
                  /* eslint-disable-next-line jsx-a11y/no-autofocus */
                  autoFocus
                  style={{
                    fontSize: '13px',
                    fontWeight: 'bold',
                    width: '100%',
                    /* eslint-disable-next-line theme-colors/no-literal-colors */
                    border: '1px solid #ccc',
                    padding: '2px',
                  }}
                />
              ) : (
                <span
                  onClick={() =>
                    this.handleCumulativeHeaderClick(cumulativeKey)
                  }
                  onKeyPress={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      this.handleCumulativeHeaderClick(cumulativeKey);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  style={{
                    cursor: 'pointer',
                    textDecoration: 'underline dotted',
                  }}
                  title={t('Click to rename')}
                >
                  {this.state.cumulativeNames[cumulativeKey] || t('Cumulative')}
                </span>
              )}
              <br />
              <select
                value={selectedValue}
                onChange={e =>
                  this.handleCumulativeChange(cumulativeKey, e.target.value)
                }
                style={{
                  fontSize: '11px',
                  marginTop: '4px',
                  width: '95%',
                  maxWidth: '140px',
                }}
              >
                {columnValues.map(value => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          </th>,
        );
      }
    }

    // Add custom calculated column headers after all regular columns and cumulative columns
    const customCalculatedColumns =
      this.props.tableOptions?.customCalculatedColumns || [];
    if (
      customCalculatedColumns.length > 0 &&
      attrIdx === 0 &&
      visibleColKeys.length > 0
    ) {
      const rowSpan = colAttrs.length + rowIncrSpan;
      customCalculatedColumns.forEach(calcCol => {
        attrValueCells.push(
          <th
            className="pvtColLabel pvtCalculatedColumnHeader"
            key={`calculatedHeader-${calcCol.name}`}
            colSpan={1}
            rowSpan={rowSpan}
            role="columnheader"
            style={{
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#f0f0f0',
              fontWeight: 'bold',
              minWidth: '150px',
              width: '150px',
            }}
          >
            {calcCol.name}
          </th>,
        );
      });
    }

    const totalCell =
      attrIdx === 0 && rowTotals ? (
        <th
          key="total"
          className="pvtTotalLabel"
          rowSpan={colAttrs.length + Math.min(rowAttrs.length, 1)}
          role="columnheader button"
          onClick={this.clickHeaderHandler(
            pivotData,
            [],
            this.props.cols,
            attrIdx,
            this.props.tableOptions.clickColumnHeaderCallback,
            false,
            true,
          )}
        >
          {t('Total (%(aggregatorName)s)', {
            aggregatorName: t(this.props.aggregatorName),
          })}
        </th>
      ) : null;

    const cells = [spaceCell, attrNameCell, ...attrValueCells, totalCell];
    return <tr key={`colAttr-${attrIdx}`}>{cells}</tr>;
  }

  renderRowHeaderRow(pivotSettings) {
    // All rowAttr header cells are rendered in spaceCell (renderColHeaderRow attrIdx=0)
    // with rowSpan=colAttrs.length+1, spanning the full header height.
    // This row only renders the "Total" label cell.
    const { colAttrs, pivotData } = pivotSettings;
    return (
      <tr key="rowHdr">
        <th
          className="pvtTotalLabel"
          key="padding"
          role="columnheader button"
          onClick={this.clickHeaderHandler(
            pivotData,
            [],
            this.props.rows,
            0,
            this.props.tableOptions.clickRowHeaderCallback,
            false,
            true,
          )}
        >
          {colAttrs.length === 0
            ? t('Total (%(aggregatorName)s)', {
                aggregatorName: t(this.props.aggregatorName),
              })
            : null}
        </th>
      </tr>
    );
  }

  renderTableRow(rowKey, rowIdx, pivotSettings) {
    // Render a single row in the pivot table.

    /* eslint-disable no-unused-vars */
    const {
      rowAttrs,
      colAttrs,
      colKeys,
      rowAttrSpans,
      visibleColKeys,
      pivotData,
      rowTotals,
      rowSubtotalDisplay,
      arrowExpanded,
      arrowCollapsed,
      cellCallbacks,
      namesMapping,
    } = pivotSettings;
    /* eslint-enable no-unused-vars */

    const {
      highlightHeaderCellsOnHover,
      omittedHighlightHeaderGroups = [],
      highlightedHeaderCells,
      cellColorFormatters,
      dateFormatters,
      showCumulativeColumns, // Get showCumulativeColumns from tableOptions
      defaultFormatter: rowDefaultFormatter,
    } = this.props.tableOptions;
    const flatRowKey = flatKey(rowKey);

    const colIncrSpan = colAttrs.length !== 0 ? 1 : 0;
    const cumulativeMetricsForRow = this.props.tableOptions?.cumulativeMetrics;
    // Create a set for quick lookup if cumulativeMetrics is specified
    const cumulativeMetricsSetForRow =
      cumulativeMetricsForRow && Array.isArray(cumulativeMetricsForRow)
        ? new Set(cumulativeMetricsForRow)
        : null;
    const frozenRowColumns = this.props.tableOptions?.frozenRowColumns || [];
    const frozenRowColumnsSet = new Set(frozenRowColumns);

    const attrValueCells = rowKey.map((r, i) => {
      let handleContextMenu;
      let valueCellClassName = 'pvtRowLabel';
      if (!omittedHighlightHeaderGroups.includes(rowAttrs[i])) {
        if (highlightHeaderCellsOnHover) {
          valueCellClassName += ' hoverable';
        }
        handleContextMenu = e =>
          this.props.onContextMenu(e, undefined, rowKey, {
            [rowAttrs[i]]: r,
          });
      }
      if (
        highlightedHeaderCells &&
        Array.isArray(highlightedHeaderCells[rowAttrs[i]]) &&
        highlightedHeaderCells[rowAttrs[i]].includes(r)
      ) {
        valueCellClassName += ' active';
      }
      const rowSpan = rowAttrSpans[rowIdx][i];
      if (rowSpan > 0) {
        const flatRowKey = flatKey(rowKey.slice(0, i + 1));
        const colSpan = 1 + (i === rowAttrs.length - 1 ? colIncrSpan : 0);
        const subtotalLevels = rowSubtotalDisplay.levels || [];
        const needRowToggle =
          rowSubtotalDisplay.enabled &&
          i !== rowAttrs.length - 1 &&
          (subtotalLevels.length === 0 || subtotalLevels.includes(i));
        const onArrowClick = needRowToggle
          ? this.toggleRowKey(flatRowKey)
          : null;

        const headerCellFormattedValue =
          dateFormatters && dateFormatters[rowAttrs[i]]
            ? dateFormatters[rowAttrs[i]](r)
            : typeof r === 'number' && rowDefaultFormatter
              ? rowDefaultFormatter(r)
              : r;

        const isFrozen = frozenRowColumnsSet.has(rowAttrs[i]);
        let leftOffset = 0;
        if (isFrozen) {
          for (let k = 0; k < i; k += 1) {
            if (frozenRowColumnsSet.has(rowAttrs[k])) {
              leftOffset += FROZEN_ROW_COLUMN_MIN_WIDTH;
            }
          }
        }
        const frozenStyle = isFrozen
          ? {
              position: 'sticky',
              left: leftOffset,
              zIndex: 2,
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#fff',
              minWidth: FROZEN_ROW_COLUMN_MIN_WIDTH,
            }
          : {};

        return (
          <th
            key={`rowKeyLabel-${i}`}
            className={valueCellClassName}
            rowSpan={rowSpan}
            colSpan={colSpan}
            role="columnheader button"
            style={frozenStyle}
            onClick={this.clickHeaderHandler(
              pivotData,
              rowKey,
              this.props.rows,
              i,
              this.props.tableOptions.clickRowHeaderCallback,
            )}
            onContextMenu={handleContextMenu}
          >
            {displayHeaderCell(
              needRowToggle,
              this.state.collapsedRows[flatRowKey]
                ? arrowCollapsed
                : arrowExpanded,
              onArrowClick,
              headerCellFormattedValue,
              namesMapping,
            )}
          </th>
        );
      }
      return null;
    });

    // Render subtotal cells for numeric row columns if configured
    const subtotalDisplayColumns = rowSubtotalDisplay.displayColumns || [];
    const isSubtotalRow = rowKey.length < rowAttrs.length;

    const attrValuePaddingCells = [];
    if (isSubtotalRow) {
      for (let i = rowKey.length; i < rowAttrs.length; i += 1) {
        const shouldDisplayValue = subtotalDisplayColumns.includes(i);
        const isLastRowAttr = i === rowAttrs.length - 1;
        const extraColSpan = isLastRowAttr ? colIncrSpan : 0;

        const isFrozenPad = frozenRowColumnsSet.has(rowAttrs[i]);
        let padLeftOffset = 0;
        if (isFrozenPad) {
          for (let k = 0; k < i; k += 1) {
            if (frozenRowColumnsSet.has(rowAttrs[k])) {
              padLeftOffset += FROZEN_ROW_COLUMN_MIN_WIDTH;
            }
          }
        }
        const frozenPadStyle = isFrozenPad
          ? {
              position: 'sticky',
              left: padLeftOffset,
              zIndex: 2,
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#fff',
              minWidth: FROZEN_ROW_COLUMN_MIN_WIDTH,
            }
          : {};

        if (shouldDisplayValue) {
          // Calculate aggregated value for this numeric column
          const colName = rowAttrs[i];

          // We need to get unique records based on all attributes up to and including this one
          // This prevents double-counting when the same row appears multiple times (e.g., for different months)
          const seenRecords = new Set();
          let sum = 0;

          this.props.data.forEach(record => {
            // Check if this record matches the current rowKey
            let matches = true;
            for (let j = 0; j < rowKey.length; j += 1) {
              if (record[rowAttrs[j]] !== rowKey[j]) {
                matches = false;
                break;
              }
            }

            if (matches) {
              // Create a unique key for this record based on all row attributes up to column i
              const recordKey = rowAttrs
                .slice(0, i + 1)
                .map(attr => record[attr])
                .join('|');

              // Only count each unique record once
              if (!seenRecords.has(recordKey)) {
                seenRecords.add(recordKey);
                const val = parseFloat(record[colName]);
                if (!Number.isNaN(val)) {
                  sum += val;
                }
              }
            }
          });

          attrValuePaddingCells.push(
            <th
              className="pvtRowLabel pvtSubtotalNumeric"
              key={`rowKeyBuffer-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              role="columnheader"
              style={{
                fontWeight: 'bold',
                textAlign: 'left',
                ...frozenPadStyle,
              }}
            >
              {rowDefaultFormatter
                ? rowDefaultFormatter(sum)
                : sum.toLocaleString('en-US', {
                    maximumFractionDigits: 2,
                    minimumFractionDigits: 0,
                  })}
            </th>,
          );
        } else {
          // Render an empty cell to maintain alignment for non-selected columns
          attrValuePaddingCells.push(
            <th
              className="pvtRowLabel"
              key={`rowKeyBuffer-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              style={frozenPadStyle}
              aria-hidden="true" // Fix jsx-a11y/control-has-associated-label
            />,
          );
        }
      }
    }

    const rowClickHandlers = cellCallbacks[flatRowKey] || {};
    const metrics = this.getMetrics(colKeys, colAttrs);
    const valueCells = [];

    // Build value cells with interspersed cumulative cells
    for (let i = 0; i < visibleColKeys.length; i += 1) {
      const colKey = visibleColKeys[i];
      const flatColKey = flatKey(colKey);
      const agg = pivotData.getAggregator(rowKey, colKey);
      const aggValue = agg.value();

      const keys = [...rowKey, ...colKey];
      let backgroundColor;
      if (cellColorFormatters) {
        Object.values(cellColorFormatters).forEach(cellColorFormatter => {
          if (Array.isArray(cellColorFormatter)) {
            keys.forEach(key => {
              if (backgroundColor) {
                return;
              }
              cellColorFormatter
                .filter(formatter => formatter.column === key)
                .forEach(formatter => {
                  const formatterResult = formatter.getColorFromValue(aggValue);
                  if (formatterResult) {
                    backgroundColor = formatterResult;
                  }
                });
            });
          }
        });
      }

      const style = agg.isSubtotal
        ? { fontWeight: 'bold' }
        : { backgroundColor };

      valueCells.push(
        <td
          role="gridcell"
          className="pvtVal"
          key={`pvtVal-${flatColKey}`}
          onClick={rowClickHandlers[flatColKey]}
          onContextMenu={e => this.props.onContextMenu(e, colKey, rowKey)}
          style={style}
        >
          {agg.format(aggValue)}
        </td>,
      );

      // Check if we should add a cumulative cell after this column
      if (metrics.length > 0 && i + 1 < visibleColKeys.length) {
        const currentMetric = colKey[0];
        const nextColKey = visibleColKeys[i + 1];
        const nextMetric = nextColKey[0];

        // If the next column is a different metric, insert cumulative cell here
        // Only show cumulative column if the metric is in cumulativeMetrics list (or if cumulativeMetrics is null/empty, show for all)
        const shouldShowCumulative =
          showCumulativeColumns &&
          currentMetric !== nextMetric &&
          (cumulativeMetricsSetForRow === null ||
            cumulativeMetricsSetForRow.has(currentMetric));
        if (shouldShowCumulative) {
          const columnValues = this.extractColumnValues(
            colKeys,
            colAttrs,
            currentMetric,
          );

          if (columnValues.length > 0) {
            const cumulativeKey = `cumulative_${currentMetric}`;
            const selectedValue =
              this.state.cumulativeSelections[cumulativeKey] ||
              columnValues[columnValues.length - 1];

            const cumulativeSum = this.calculateCumulative(
              rowKey,
              currentMetric,
              selectedValue,
              columnValues,
              pivotData,
              colAttrs,
            );

            // Use the aggregator's format function for consistent formatting
            const dummyColKey = [currentMetric, columnValues[0]];
            const dummyAgg = pivotData.getAggregator(rowKey, dummyColKey);

            // Check if this is a subtotal row
            const isSubtotalRowForCumulative = rowKey.length < rowAttrs.length;

            // Format the cumulative sum - handle large numbers properly
            let formattedValue;
            try {
              // Try to use the aggregator's formatter
              formattedValue = dummyAgg.format(cumulativeSum);
              // If result contains scientific notation, format manually
              if (
                formattedValue.includes('e+') ||
                formattedValue.includes('e-')
              ) {
                formattedValue = cumulativeSum.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                  minimumFractionDigits: 0,
                });
              }
            } catch (e) {
              formattedValue = cumulativeSum.toLocaleString('en-US', {
                maximumFractionDigits: 2,
                minimumFractionDigits: 0,
              });
            }

            valueCells.push(
              <td
                role="gridcell"
                className="pvtVal pvtCumulative"
                key={`cumulativeCell-${currentMetric}`}
                style={{
                  /* eslint-disable-next-line theme-colors/no-literal-colors */
                  backgroundColor: '#f8f8f8',
                  fontWeight: isSubtotalRowForCumulative ? 'bold' : 'normal',
                }}
              >
                {formattedValue}
              </td>,
            );
          }
        }
      }
    }

    // Add cumulative cell for the last metric
    if (
      showCumulativeColumns &&
      metrics.length > 0 &&
      visibleColKeys.length > 0
    ) {
      const lastColKey = visibleColKeys[visibleColKeys.length - 1];
      const lastMetric = lastColKey[0];
      const columnValues = this.extractColumnValues(
        colKeys,
        colAttrs,
        lastMetric,
      );

      if (columnValues.length > 0) {
        const cumulativeKey = `cumulative_${lastMetric}`;
        const selectedValue =
          this.state.cumulativeSelections[cumulativeKey] ||
          columnValues[columnValues.length - 1];

        const cumulativeSum = this.calculateCumulative(
          rowKey,
          lastMetric,
          selectedValue,
          columnValues,
          pivotData,
          colAttrs,
        );

        // Use the aggregator's format function for consistent formatting
        const dummyColKey = [lastMetric, columnValues[0]];
        const dummyAgg = pivotData.getAggregator(rowKey, dummyColKey);

        // Check if this is a subtotal row
        const isSubtotalRowForCumulative = rowKey.length < rowAttrs.length;

        // Format the cumulative sum - handle large numbers properly
        let formattedValue;
        try {
          // Try to use the aggregator's formatter
          formattedValue = dummyAgg.format(cumulativeSum);
          // If result contains scientific notation, format manually
          if (formattedValue.includes('e+') || formattedValue.includes('e-')) {
            formattedValue = cumulativeSum.toLocaleString('en-US', {
              maximumFractionDigits: 2,
              minimumFractionDigits: 0,
            });
          }
        } catch (e) {
          formattedValue = cumulativeSum.toLocaleString('en-US', {
            maximumFractionDigits: 2,
            minimumFractionDigits: 0,
          });
        }

        valueCells.push(
          <td
            role="gridcell"
            className="pvtVal pvtCumulative"
            key={`cumulativeCell-${lastMetric}`}
            style={{
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#f8f8f8',
              fontWeight: isSubtotalRowForCumulative ? 'bold' : 'normal',
            }}
          >
            {formattedValue}
          </td>,
        );
      }
    }

    // Handle single column attribute case (no metrics)
    if (
      showCumulativeColumns &&
      colAttrs.length === 1 &&
      visibleColKeys.length > 0
    ) {
      const columnValues = this.extractColumnValues(colKeys, colAttrs);

      if (columnValues.length > 0) {
        const cumulativeKey = 'cumulative';
        const selectedValue =
          this.state.cumulativeSelections[cumulativeKey] ||
          columnValues[columnValues.length - 1];

        const cumulativeSum = this.calculateCumulative(
          rowKey,
          null,
          selectedValue,
          columnValues,
          pivotData,
          colAttrs,
        );

        // Use the aggregator's format function for consistent formatting
        const dummyAgg = pivotData.getAggregator(rowKey, [columnValues[0]]);

        // Check if this is a subtotal row
        const isSubtotalRowForCumulative = rowKey.length < rowAttrs.length;

        // Format the cumulative sum - handle large numbers properly
        let formattedValue;
        try {
          // Try to use the aggregator's formatter
          formattedValue = dummyAgg.format(cumulativeSum);
          // If result contains scientific notation, format manually
          if (formattedValue.includes('e+') || formattedValue.includes('e-')) {
            formattedValue = cumulativeSum.toLocaleString('en-US', {
              maximumFractionDigits: 2,
              minimumFractionDigits: 0,
            });
          }
        } catch (e) {
          formattedValue = cumulativeSum.toLocaleString('en-US', {
            maximumFractionDigits: 2,
            minimumFractionDigits: 0,
          });
        }

        valueCells.push(
          <td
            role="gridcell"
            className="pvtVal pvtCumulative"
            key="cumulativeCell"
            style={{
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#f8f8f8',
              fontWeight: isSubtotalRowForCumulative ? 'bold' : 'normal',
            }}
          >
            {formattedValue}
          </td>,
        );
      }
    }

    // Render custom calculated columns as separate columns (not split by column attributes)
    const customCalculatedCells = [];
    const customCalculatedColumns =
      this.props.tableOptions?.customCalculatedColumns || [];
    const dataWithCalculatedColumns =
      this.props.tableOptions?.dataWithCalculatedColumns || [];
    const evaluateFormula = this.props.tableOptions?.evaluateFormula;
    const cumulativeColumnNames =
      this.props.tableOptions?.cumulativeColumnNames || '{}';

    if (
      customCalculatedColumns.length > 0 &&
      dataWithCalculatedColumns.length > 0 &&
      evaluateFormula
    ) {
      // Check if this is a subtotal row
      const isSubtotalRowForCalculated = rowKey.length < rowAttrs.length;

      // Use unified helper to build enriched record with all aggregated values
      const enrichedRecord = this.buildEnrichedRecord(
        rowKey,
        [], // colKey is empty for calculated columns (they're not split by columns)
        pivotData,
        rowAttrs,
        colAttrs,
        visibleColKeys,
        colKeys,
        dataWithCalculatedColumns,
        {
          showCumulativeColumns,
          cumulativeMetrics: cumulativeMetricsForRow,
          cumulativeColumnNames,
          metrics,
        },
      );

      // Calculate custom calculated columns using enriched record
      const defaultFormatter = this.props.tableOptions?.defaultFormatter;
      customCalculatedColumns.forEach(calcCol => {
        const calculatedValue = evaluateFormula(
          calcCol.formula,
          enrichedRecord,
        );

        if (calculatedValue !== null && calculatedValue !== undefined) {
          // Use the default formatter if available (respects valueFormat including Indian formatting)
          // Otherwise fall back to suffix notation for backward compatibility
          let formattedValue;
          if (defaultFormatter && typeof calculatedValue === 'number') {
            try {
              formattedValue = defaultFormatter(calculatedValue);
            } catch (e) {
              // Fallback to suffix notation if formatter fails
              formattedValue = formatNumberWithSuffix(calculatedValue);
            }
          } else {
            formattedValue = formatNumberWithSuffix(calculatedValue);
          }

          customCalculatedCells.push(
            <td
              role="gridcell"
              className="pvtVal pvtCalculatedColumn"
              key={`calculated-${calcCol.name}`}
              style={{
                /* eslint-disable-next-line theme-colors/no-literal-colors */
                backgroundColor: '#f8f8f8',
                fontWeight: isSubtotalRowForCalculated ? 'bold' : 'normal',
              }}
            >
              {formattedValue}
            </td>,
          );
        }
      });
    }

    let totalCell = null;
    if (rowTotals) {
      const agg = pivotData.getAggregator(rowKey, []);
      const aggValue = agg.value();
      totalCell = (
        <td
          role="gridcell"
          key="total"
          className="pvtTotal"
          onClick={this.clickHeaderHandler(
            pivotData,
            rowKey,
            this.props.rows,
            rowAttrs.length - 1, // Fix: Use rowAttrs.length - 1 for attrIdx
            this.props.tableOptions.clickRowHeaderCallback,
            false,
            true,
          )}
          onContextMenu={e => this.props.onContextMenu(e, undefined, rowKey)}
        >
          {agg.format(aggValue)}
        </td>
      );
    }

    const rowCells = [
      ...attrValueCells,
      ...attrValuePaddingCells,
      ...valueCells,
      ...customCalculatedCells,
      totalCell,
    ];

    return <tr key={`keyRow-${flatRowKey}`}>{rowCells}</tr>;
  }

  renderTotalsRow(pivotSettings) {
    // Render the final totals rows that has the totals for all the columns.

    /* eslint-disable no-unused-vars */
    const {
      rowAttrs,
      colAttrs,
      colKeys,
      visibleColKeys,
      rowTotals,
      pivotData,
      colTotalCallbacks,
      grandTotalCallback,
      rowSubtotalDisplay,
    } = pivotSettings;
    /* eslint-enable no-unused-vars */

    const colTotals =
      this.props.tableOptions?.colTotals || rowAttrs.length === 0;
    const colIncrSpan = colAttrs.length !== 0 ? 1 : 0; // Defined colIncrSpan
    const showCumulativeColumns =
      this.props.tableOptions?.showCumulativeColumns === true;
    const cumulativeMetricsForTotals =
      this.props.tableOptions?.cumulativeMetrics;
    // Create a set for quick lookup if cumulativeMetrics is specified
    const cumulativeMetricsSetForTotals =
      cumulativeMetricsForTotals && Array.isArray(cumulativeMetricsForTotals)
        ? new Set(cumulativeMetricsForTotals)
        : null;

    // Columns from Rows section for which a grand total should be shown
    const totalNumericRows = this.props.tableOptions?.totalNumericRows || [];
    const totalNumericRowsSet = new Set(totalNumericRows);
    const totalDefaultFormatter = this.props.tableOptions?.defaultFormatter;

    // Frozen row columns for totals row
    const frozenRowColumnsForTotals =
      this.props.tableOptions?.frozenRowColumns || [];
    const frozenRowColumnsSetForTotals = new Set(frozenRowColumnsForTotals);

    const totalLabelCells = [];
    if (rowTotals) {
      // Determine which columns are actual row attributes vs. numeric data columns
      const numRowAttrs = rowAttrs.length;
      const subtotalDisplayColumns = rowSubtotalDisplay.displayColumns || [];

      for (let i = 0; i < numRowAttrs; i += 1) {
        const isLastRowAttr = i === numRowAttrs - 1;
        const extraColSpan = isLastRowAttr ? colIncrSpan : 0;
        const shouldDisplayValue = subtotalDisplayColumns.includes(i);
        const isFrozenTotal = frozenRowColumnsSetForTotals.has(rowAttrs[i]);
        let totalLeftOffset = 0;
        if (isFrozenTotal) {
          for (let k = 0; k < i; k += 1) {
            if (frozenRowColumnsSetForTotals.has(rowAttrs[k])) {
              totalLeftOffset += FROZEN_ROW_COLUMN_MIN_WIDTH;
            }
          }
        }
        const frozenTotalStyle = isFrozenTotal
          ? {
              position: 'sticky',
              left: totalLeftOffset,
              zIndex: 2,
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#fff',
              minWidth: FROZEN_ROW_COLUMN_MIN_WIDTH,
            }
          : {};

        if (shouldDisplayValue) {
          const colName = rowAttrs[i];
          // Deduplicate by full row key so each logical row is counted once
          const seenRowKeys = new Set();
          let sum = 0;
          this.props.data.forEach(record => {
            const rowKey = rowAttrs.map(attr => record[attr]).join('|');
            if (seenRowKeys.has(rowKey)) {
              return;
            }
            seenRowKeys.add(rowKey);
            const val = parseFloat(record[colName]);
            if (!Number.isNaN(val)) {
              sum += val;
            }
          });

          totalLabelCells.push(
            <th
              className="pvtTotalLabel pvtSubtotalNumeric"
              key={`totalLabel-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              role="columnheader"
              style={{
                fontWeight: 'bold',
                textAlign: 'left',
                ...frozenTotalStyle,
              }}
            >
              {totalDefaultFormatter
                ? totalDefaultFormatter(sum)
                : sum.toLocaleString('en-US', {
                    maximumFractionDigits: 2,
                    minimumFractionDigits: 0,
                  })}
            </th>,
          );
        } else {
          // Render an empty cell for non-selected row attributes
          totalLabelCells.push(
            <th
              className="pvtTotalLabel"
              key={`totalLabel-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              style={frozenTotalStyle}
              aria-hidden="true" // Fix jsx-a11y/control-has-associated-label
            />,
          );
        }
      }
    } else {
      // If rowTotals is false, still render cells for rowAttrs alignment.
      // First cell shows the "Total" label; subsequent cells show a grand-total
      // sum if the row attribute is in totalNumericRows, otherwise empty.
      for (let i = 0; i < rowAttrs.length; i += 1) {
        const isLastRowAttr = i === rowAttrs.length - 1;
        const extraColSpan = isLastRowAttr ? colIncrSpan : 0;
        const isFirstCell = i === 0;
        const colName = rowAttrs[i];
        const showNumericTotal =
          !isFirstCell && totalNumericRowsSet.has(colName);
        const isFrozenTotal = frozenRowColumnsSetForTotals.has(colName);
        let totalLeftOffset2 = 0;
        if (isFrozenTotal) {
          for (let k = 0; k < i; k += 1) {
            if (frozenRowColumnsSetForTotals.has(rowAttrs[k])) {
              totalLeftOffset2 += FROZEN_ROW_COLUMN_MIN_WIDTH;
            }
          }
        }
        const frozenTotalStyle = isFrozenTotal
          ? {
              position: 'sticky',
              left: totalLeftOffset2,
              zIndex: 2,
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#fff',
              minWidth: FROZEN_ROW_COLUMN_MIN_WIDTH,
            }
          : {};

        if (showNumericTotal) {
          // Compute grand total sum for this numeric row column.
          // Data has one record per (row, col) cell, so the same row appears in
          // multiple records. Deduplicate by full row key to sum each row once.
          const seenRowKeys = new Set();
          let sum = 0;
          this.props.data.forEach(record => {
            const rowKey = rowAttrs.map(attr => record[attr]).join('|');
            if (seenRowKeys.has(rowKey)) {
              return;
            }
            seenRowKeys.add(rowKey);
            const val = parseFloat(record[colName]);
            if (!Number.isNaN(val)) {
              sum += val;
            }
          });

          totalLabelCells.push(
            <th
              className="pvtTotalLabel pvtGrandTotalNumeric"
              key={`totalLabel-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              role="columnheader"
              style={{
                fontWeight: 'bold',
                textAlign: 'right',
                ...frozenTotalStyle,
              }}
            >
              {totalDefaultFormatter
                ? totalDefaultFormatter(sum)
                : sum.toLocaleString('en-US', {
                    maximumFractionDigits: 2,
                    minimumFractionDigits: 0,
                  })}
            </th>,
          );
        } else if (isFirstCell && colTotals && rowAttrs.length > 0) {
          // Render "Total" label in bold for column totals
          totalLabelCells.push(
            <th
              className="pvtTotalLabel"
              key={`totalLabel-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              role="columnheader"
              style={{ fontWeight: 'bold', ...frozenTotalStyle }}
            >
              {t('Total (%(aggregatorName)s)', {
                aggregatorName: t(this.props.aggregatorName),
              })}
            </th>,
          );
        } else {
          // Render empty cell for other row attributes
          totalLabelCells.push(
            <th
              className="pvtTotalLabel"
              key={`totalLabel-${i}`}
              colSpan={1 + extraColSpan}
              rowSpan={1}
              style={frozenTotalStyle}
              aria-hidden="true" // Fix jsx-a11y/control-has-associated-label
            />,
          );
        }
      }
    }

    const metrics = this.getMetrics(colKeys, colAttrs);
    const totalValueCells = [];

    // Build total value cells with interspersed cumulative totals
    for (let i = 0; i < visibleColKeys.length; i += 1) {
      const colKey = visibleColKeys[i];
      const flatColKey = flatKey(colKey);
      const agg = pivotData.getAggregator([], colKey);
      const aggValue = agg.value();

      totalValueCells.push(
        <td
          role="gridcell"
          className="pvtTotal pvtRowTotal"
          key={`total-${flatColKey}`}
          onClick={colTotalCallbacks[flatColKey]}
          onContextMenu={e => this.props.onContextMenu(e, colKey, undefined)}
          style={{ padding: '5px' }}
        >
          {agg.format(aggValue)}
        </td>,
      );

      // Check if we should add a cumulative total cell after this column
      if (metrics.length > 0 && i + 1 < visibleColKeys.length) {
        const currentMetric = colKey[0];
        const nextColKey = visibleColKeys[i + 1];
        const nextMetric = nextColKey[0];

        // If the next column is a different metric, insert cumulative total here
        // Only show cumulative column if the metric is in cumulativeMetrics list (or if cumulativeMetrics is null/empty, show for all)
        const shouldShowCumulative =
          showCumulativeColumns &&
          currentMetric !== nextMetric &&
          (cumulativeMetricsSetForTotals === null ||
            cumulativeMetricsSetForTotals.has(currentMetric));
        if (shouldShowCumulative) {
          const columnValues = this.extractColumnValues(
            colKeys,
            colAttrs,
            currentMetric,
          );

          if (columnValues.length > 0) {
            const cumulativeKey = `cumulative_${currentMetric}`;
            const selectedValue =
              this.state.cumulativeSelections[cumulativeKey] ||
              columnValues[columnValues.length - 1];

            const cumulativeSum = this.calculateCumulative(
              [], // Empty rowKey for totals
              currentMetric,
              selectedValue,
              columnValues,
              pivotData,
              colAttrs,
            );

            // Use the aggregator's format function for consistent formatting
            const dummyColKey = [currentMetric, columnValues[0]];
            const dummyAgg = pivotData.getAggregator([], dummyColKey);

            // Format the cumulative sum - handle large numbers properly
            let formattedValue;
            try {
              // Try to use the aggregator's formatter
              formattedValue = dummyAgg.format(cumulativeSum);
              // If result contains scientific notation, format manually
              if (
                formattedValue.includes('e+') ||
                formattedValue.includes('e-')
              ) {
                formattedValue = cumulativeSum.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                  minimumFractionDigits: 0,
                });
              }
            } catch (e) {
              formattedValue = cumulativeSum.toLocaleString('en-US', {
                maximumFractionDigits: 2,
                minimumFractionDigits: 0,
              });
            }

            totalValueCells.push(
              <td
                role="gridcell"
                className="pvtTotal pvtRowTotal pvtCumulativeTotal"
                key={`cumulativeTotal-${currentMetric}`}
                style={{
                  /* eslint-disable-next-line theme-colors/no-literal-colors */
                  backgroundColor: '#f8f8f8',
                  fontWeight: 'bold',
                  padding: '5px',
                  minWidth: '150px',
                }}
              >
                {formattedValue}
              </td>,
            );
          }
        }
      }
    }

    // Add cumulative total cell for the last metric
    if (
      showCumulativeColumns &&
      metrics.length > 0 &&
      visibleColKeys.length > 0
    ) {
      const lastColKey = visibleColKeys[visibleColKeys.length - 1];
      const lastMetric = lastColKey[0];
      const columnValues = this.extractColumnValues(
        colKeys,
        colAttrs,
        lastMetric,
      );

      if (columnValues.length > 0) {
        const cumulativeKey = `cumulative_${lastMetric}`;
        const selectedValue =
          this.state.cumulativeSelections[cumulativeKey] ||
          columnValues[columnValues.length - 1];

        const cumulativeSum = this.calculateCumulative(
          [], // Empty rowKey for totals
          lastMetric,
          selectedValue,
          columnValues,
          pivotData,
          colAttrs,
        );

        // Use the aggregator's format function for consistent formatting
        const dummyColKey = [lastMetric, columnValues[0]];
        const dummyAgg = pivotData.getAggregator([], dummyColKey);

        // Format the cumulative sum - handle large numbers properly
        let formattedValue;
        try {
          // Try to use the aggregator's formatter
          formattedValue = dummyAgg.format(cumulativeSum);
          // If result contains scientific notation, format manually
          if (formattedValue.includes('e+') || formattedValue.includes('e-')) {
            formattedValue = cumulativeSum.toLocaleString('en-US', {
              maximumFractionDigits: 2,
              minimumFractionDigits: 0,
            });
          }
        } catch (e) {
          formattedValue = cumulativeSum.toLocaleString('en-US', {
            maximumFractionDigits: 2,
            minimumFractionDigits: 0,
          });
        }

        totalValueCells.push(
          <td
            role="gridcell"
            className="pvtTotal pvtRowTotal pvtCumulativeTotal"
            key="cumulativeTotal"
            style={{
              /* eslint-disable-next-line theme-colors/no-literal-colors */
              backgroundColor: '#f8f8f8',
              fontWeight: 'bold',
              padding: '5px',
              minWidth: '150px',
            }}
          >
            {formattedValue}
          </td>,
        );
      }
    }

    let grandTotalCell = null;
    if (rowTotals) {
      const agg = pivotData.getAggregator([], []);
      const aggValue = agg.value();
      grandTotalCell = (
        <td
          role="gridcell"
          key="total"
          className="pvtGrandTotal pvtRowTotal"
          onClick={grandTotalCallback}
          onContextMenu={e => this.props.onContextMenu(e, undefined, undefined)}
        >
          {agg.format(aggValue)}
        </td>
      );
    }

    // Add custom calculated columns to totals row
    const customCalculatedTotalCells = [];
    const customCalculatedColumns =
      this.props.tableOptions?.customCalculatedColumns || [];
    const dataWithCalculatedColumns =
      this.props.tableOptions?.dataWithCalculatedColumns || [];
    const evaluateFormula = this.props.tableOptions?.evaluateFormula;
    const cumulativeColumnNames =
      this.props.tableOptions?.cumulativeColumnNames || '{}';

    if (
      customCalculatedColumns.length > 0 &&
      dataWithCalculatedColumns.length > 0 &&
      evaluateFormula
    ) {
      // Use unified helper to build enriched record for totals row (empty rowKey = grand total)
      const enrichedRecord = this.buildEnrichedRecord(
        [], // Empty rowKey for totals
        [], // colKey is empty for calculated columns
        pivotData,
        rowAttrs,
        colAttrs,
        visibleColKeys,
        colKeys,
        dataWithCalculatedColumns,
        {
          showCumulativeColumns,
          cumulativeMetrics: cumulativeMetricsForTotals,
          cumulativeColumnNames,
          metrics,
        },
      );

      // Calculate totals for custom calculated columns
      const defaultFormatterForTotals =
        this.props.tableOptions?.defaultFormatter;
      customCalculatedColumns.forEach(calcCol => {
        // For totals, we calculate the formula once with aggregated values
        // This works for additive formulas, but may not be correct for ratios
        const calculatedValue = evaluateFormula(
          calcCol.formula,
          enrichedRecord,
        );

        if (calculatedValue !== null && calculatedValue !== undefined) {
          // Use the default formatter if available (respects valueFormat including Indian formatting)
          // Otherwise fall back to suffix notation for backward compatibility
          let formattedValue;
          if (
            defaultFormatterForTotals &&
            typeof calculatedValue === 'number'
          ) {
            try {
              formattedValue = defaultFormatterForTotals(calculatedValue);
            } catch (e) {
              // Fallback to suffix notation if formatter fails
              formattedValue = formatNumberWithSuffix(calculatedValue);
            }
          } else {
            formattedValue = formatNumberWithSuffix(calculatedValue);
          }

          customCalculatedTotalCells.push(
            <td
              role="gridcell"
              className="pvtTotal pvtRowTotal pvtCalculatedColumn"
              key={`calculatedTotal-${calcCol.name}`}
              style={{
                /* eslint-disable-next-line theme-colors/no-literal-colors */
                backgroundColor: '#f8f8f8',
                fontWeight: 'bold',
                padding: '5px',
              }}
            >
              {formattedValue}
            </td>,
          );
        }
      });
    }

    const totalCells = [
      ...totalLabelCells,
      ...totalValueCells,
      ...customCalculatedTotalCells,
      grandTotalCell,
    ];

    return (
      <tr key="total" className="pvtRowTotals">
        {totalCells}
      </tr>
    );
  }

  visibleKeys(keys, collapsed, numAttrs, subtotalDisplay) {
    return keys.filter(
      key =>
        // Is the key hidden by one of its parents?
        !key.some((k, j) => collapsed[flatKey(key.slice(0, j))]) &&
        // Leaf key.
        (key.length === numAttrs ||
          // Children hidden. Must show total.
          flatKey(key) in collapsed ||
          // Don't hide totals.
          !subtotalDisplay.hideOnExpand),
    );
  }

  isDashboardEditMode() {
    return document.contains(document.querySelector('.dashboard--editing'));
  }

  render() {
    if (this.cachedProps !== this.props) {
      this.cachedProps = this.props;
      this.cachedBasePivotSettings = this.getBasePivotSettings();
    }
    const {
      colAttrs,
      rowAttrs,
      rowKeys,
      colKeys,
      colTotals,
      rowSubtotalDisplay,
      colSubtotalDisplay,
    } = this.cachedBasePivotSettings;

    // Extract showCumulativeColumns prop
    // const tableOptions = this.props.tableOptions || {}; // Removed as it's not used here
    // const showCumulativeColumns = tableOptions.showCumulativeColumns === true; // Removed as it's not used here

    // Need to account for exclusions to compute the effective row
    // and column keys.
    const visibleRowKeys = this.visibleKeys(
      rowKeys,
      this.state.collapsedRows,
      rowAttrs.length,
      rowSubtotalDisplay,
    );
    const visibleColKeys = this.visibleKeys(
      colKeys,
      this.state.collapsedCols,
      colAttrs.length,
      colSubtotalDisplay,
    );

    const pivotSettings = {
      visibleRowKeys,
      maxRowVisible: Math.max(...visibleRowKeys.map(k => k.length)),
      visibleColKeys,
      maxColVisible: Math.max(...visibleColKeys.map(k => k.length)),
      rowAttrSpans: this.calcAttrSpans(visibleRowKeys, rowAttrs.length),
      colAttrSpans: this.calcAttrSpans(visibleColKeys, colAttrs.length),
      ...this.cachedBasePivotSettings,
    };

    const frozenRowColumns = this.props.tableOptions?.frozenRowColumns || [];
    const hasFrozenCols = frozenRowColumns.length > 0;

    return (
      <Styles isDashboardEditMode={this.isDashboardEditMode()}>
        <table
          className={`pvtTable${
            hasFrozenCols ? ' pvtTable--hasFrozenCols' : ''
          }`}
          role="grid"
        >
          {hasFrozenCols && rowAttrs.length > 0 && (
            <colgroup>
              {rowAttrs.map((r, i) => (
                <col
                  key={`col-${i}`}
                  style={{
                    minWidth: frozenRowColumns.includes(r)
                      ? FROZEN_ROW_COLUMN_MIN_WIDTH
                      : undefined,
                  }}
                />
              ))}
            </colgroup>
          )}
          <thead>
            {colAttrs.map((c, j) =>
              this.renderColHeaderRow(c, j, pivotSettings),
            )}
            {rowAttrs.length !== 0 && this.renderRowHeaderRow(pivotSettings)}
          </thead>
          <tbody>
            {visibleRowKeys.map((r, i) =>
              this.renderTableRow(r, i, pivotSettings),
            )}
            {colTotals && this.renderTotalsRow(pivotSettings)}
          </tbody>
        </table>
      </Styles>
    );
  }
}

TableRenderer.propTypes = {
  ...PivotData.propTypes,
  tableOptions: PropTypes.object,
  onContextMenu: PropTypes.func,
};
TableRenderer.defaultProps = { ...PivotData.defaultProps, tableOptions: {} };
