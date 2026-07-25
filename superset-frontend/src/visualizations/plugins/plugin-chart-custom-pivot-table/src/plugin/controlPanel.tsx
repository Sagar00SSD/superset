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
  ensureIsArray,
  isAdhocColumn,
  isPhysicalColumn,
  QueryFormMetric,
  SMART_DATE_ID,
  t,
  validateNonEmpty,
} from '@superset-ui/core';
import {
  ControlPanelConfig,
  D3_TIME_FORMAT_OPTIONS,
  sharedControls,
  Dataset,
  getStandardizedControls,
} from '@superset-ui/chart-controls';
import { MetricsLayoutEnum } from '../types';

const config: ControlPanelConfig = {
  controlPanelSections: [
    {
      label: t('Query'),
      expanded: true,
      controlSetRows: [
        [
          {
            name: 'groupbyColumns',
            config: {
              ...sharedControls.groupby,
              label: t('Columns'),
              description: t('Columns to group by on the columns'),
            },
          },
        ],
        [
          {
            name: 'groupbyRows',
            config: {
              ...sharedControls.groupby,
              label: t('Rows'),
              description: t('Columns to group by on the rows'),
            },
          },
        ],
        [
          {
            name: 'time_grain_sqla',
            config: {
              ...sharedControls.time_grain_sqla,
              visibility: ({ controls }) => {
                const dttmLookup = Object.fromEntries(
                  ensureIsArray(controls?.groupbyColumns?.options).map(
                    option => [option.column_name, option.is_dttm],
                  ),
                );

                return [
                  ...ensureIsArray(controls?.groupbyColumns.value),
                  ...ensureIsArray(controls?.groupbyRows.value),
                ]
                  .map(selection => {
                    if (isAdhocColumn(selection)) {
                      return true;
                    }
                    if (isPhysicalColumn(selection)) {
                      return !!dttmLookup[selection];
                    }
                    return false;
                  })
                  .some(Boolean);
              },
            },
          },
          'temporal_columns_lookup',
        ],
        [
          {
            name: 'metrics',
            config: {
              ...sharedControls.metrics,
              validators: [validateNonEmpty],
              rerender: ['conditional_formatting'],
            },
          },
        ],
        [
          {
            name: 'metricsLayout',
            config: {
              type: 'RadioButtonControl',
              renderTrigger: true,
              label: t('Apply metrics on'),
              default: MetricsLayoutEnum.COLUMNS,
              options: [
                [MetricsLayoutEnum.COLUMNS, t('Columns')],
                [MetricsLayoutEnum.ROWS, t('Rows')],
              ],
              description: t(
                'Use metrics as a top level group for columns or for rows',
              ),
            },
          },
        ],
        [
          {
            name: 'pivotMetrics',
            config: {
              type: 'SelectControl',
              label: t('Metrics to pivot by columns'),
              description: t(
                'Select metrics that should be split into multiple columns based on column dimensions. ' +
                  'Metrics not selected here will remain as single columns regardless of column dimensions. ' +
                  'If no metrics are selected, all metrics will be pivoted (default behavior).',
              ),
              multi: true,
              freeForm: false,
              clearable: true,
              default: [],
              renderTrigger: true,
              rerender: ['metrics'],
              mapStateToProps: explore => {
                const metrics =
                  (explore?.controls?.metrics?.value as QueryFormMetric[]) ??
                  [];
                const choices = metrics.map((metric, idx) => {
                  let label: string;
                  if (typeof metric === 'string') {
                    label = metric;
                  } else {
                    const { label: metricLabel } = metric;
                    if (metricLabel) {
                      label = metricLabel;
                    } else if (
                      'metric_name' in metric &&
                      (metric as { metric_name?: string }).metric_name
                    ) {
                      label = (metric as { metric_name: string }).metric_name;
                    } else {
                      label = `Metric ${idx + 1}`;
                    }
                  }
                  // Use index as value to ensure unique matching
                  return [idx.toString(), label];
                });
                return { choices };
              },
            },
          },
        ],
        ['adhoc_filters'],
        ['series_limit'],
        [
          {
            name: 'row_limit',
            config: {
              ...sharedControls.row_limit,
              label: t('Cell limit'),
              description: t('Limits the number of cells that get retrieved.'),
            },
          },
        ],
        // TODO(kgabryje): add series_columns control after control panel is redesigned to avoid clutter
        [
          {
            name: 'series_limit_metric',
            config: {
              ...sharedControls.series_limit_metric,
              description: t(
                'Metric used to define how the top series are sorted if a series or cell limit is present. ' +
                  'If undefined reverts to the first metric (where appropriate).',
              ),
            },
          },
        ],
        [
          {
            name: 'order_desc',
            config: {
              type: 'CheckboxControl',
              label: t('Sort Descending'),
              default: true,
              description: t('Whether to sort descending or ascending'),
            },
          },
        ],
      ],
    },
    {
      label: t('Options'),
      expanded: true,
      tabOverride: 'data',
      controlSetRows: [
        [
          {
            name: 'aggregateFunction',
            config: {
              type: 'SelectControl',
              label: t('Aggregation function'),
              clearable: false,
              choices: [
                ['Count', t('Count')],
                ['Count Unique Values', t('Count Unique Values')],
                ['List Unique Values', t('List Unique Values')],
                ['Sum', t('Sum')],
                ['Average', t('Average')],
                ['Median', t('Median')],
                ['Sample Variance', t('Sample Variance')],
                ['Sample Standard Deviation', t('Sample Standard Deviation')],
                ['Minimum', t('Minimum')],
                ['Maximum', t('Maximum')],
                ['First', t('First')],
                ['Last', t('Last')],
                ['Sum as Fraction of Total', t('Sum as Fraction of Total')],
                ['Sum as Fraction of Rows', t('Sum as Fraction of Rows')],
                ['Sum as Fraction of Columns', t('Sum as Fraction of Columns')],
                ['Count as Fraction of Total', t('Count as Fraction of Total')],
                ['Count as Fraction of Rows', t('Count as Fraction of Rows')],
                [
                  'Count as Fraction of Columns',
                  t('Count as Fraction of Columns'),
                ],
              ],
              default: 'Sum',
              description: t(
                'Aggregate function to apply when pivoting and computing the total rows and columns',
              ),
              renderTrigger: true,
            },
          },
        ],
        [
          {
            name: 'metricAggregationMapping',
            config: {
              type: 'TextControl',
              label: t('Aggregation function per metric (JSON)'),
              default: '{}',
              renderTrigger: true,
              description: t(
                'JSON mapping of metric names to aggregation functions. Format: {"Metric Name": "Sum", "Another Metric": "Average"}. If not specified, the default aggregation function will be used for all metrics. Available functions: Sum, Average, Count, Median, Minimum, Maximum, etc.',
              ),
            },
          },
        ],
        [
          {
            name: 'rowTotals',
            config: {
              type: 'CheckboxControl',
              label: t('Show rows total'),
              default: false,
              renderTrigger: true,
              description: t('Display row level total'),
            },
          },
        ],
        [
          {
            name: 'rowSubTotals',
            config: {
              type: 'CheckboxControl',
              label: t('Show rows subtotal'),
              default: false,
              renderTrigger: true,
              description: t('Display row level subtotal'),
            },
          },
        ],
        [
          {
            name: 'rowSubtotalLevels',
            config: {
              type: 'SelectControl',
              label: t('Row subtotal levels'),
              multi: true,
              freeForm: false,
              clearable: true,
              default: [],
              renderTrigger: true,
              rerender: ['groupbyRows'],
              description: t(
                'Select specific row attributes to show subtotals for. If empty, shows subtotals for all row levels. Levels are 0-indexed (0 = first row attribute).',
              ),
              mapStateToProps: explore => ({
                choices: ensureIsArray(
                  explore?.controls?.groupbyRows?.value,
                ).map((col, idx) => {
                  const colObj = col as {
                    label?: unknown;
                    sqlExpression?: unknown;
                  };
                  const label: unknown =
                    (typeof col === 'object' && col !== null && colObj.label
                      ? colObj.label
                      : null) ??
                    (typeof col === 'object' &&
                    col !== null &&
                    colObj.sqlExpression
                      ? colObj.sqlExpression
                      : null) ??
                    col;
                  return [idx, `${idx}: ${label}`];
                }),
              }),
              visibility: ({ controls }) =>
                controls?.rowSubTotals?.value === true,
            },
          },
        ],
        [
          {
            name: 'rowSubtotalColumns',
            config: {
              type: 'SelectControl',
              label: t('Row subtotal display columns'),
              multi: true,
              freeForm: false,
              clearable: true,
              default: [],
              renderTrigger: true,
              rerender: ['groupbyRows'],
              description: t(
                'Select numeric row attributes to display aggregated values in subtotal rows. These should be numeric columns from the Rows section.',
              ),
              mapStateToProps: explore => ({
                choices: ensureIsArray(
                  explore?.controls?.groupbyRows?.value,
                ).map((col, idx) => {
                  const colObj = col as {
                    label?: unknown;
                    sqlExpression?: unknown;
                  };
                  const label: unknown =
                    (typeof col === 'object' && col !== null && colObj.label
                      ? colObj.label
                      : null) ??
                    (typeof col === 'object' &&
                    col !== null &&
                    colObj.sqlExpression
                      ? colObj.sqlExpression
                      : null) ??
                    col;
                  return [idx, `${idx}: ${label}`];
                }),
              }),
              visibility: ({ controls }) =>
                controls?.rowSubTotals?.value === true,
            },
          },
        ],
        [
          {
            name: 'showCumulativeColumns',
            config: {
              type: 'CheckboxControl',
              label: t('Show cumulative columns'),
              default: false,
              renderTrigger: true,
              description: t(
                'Display cumulative sum columns after each metric. Cumulative columns calculate the sum from the first column value to a selected value via dropdown.',
              ),
            },
          },
        ],
        [
          {
            name: 'cumulativeMetrics',
            config: {
              type: 'SelectControl',
              label: t('Metrics for cumulative columns'),
              description: t(
                'Select metrics that should display cumulative columns. If no metrics are selected, cumulative columns will be shown for all metrics (when enabled).',
              ),
              multi: true,
              freeForm: false,
              clearable: true,
              default: [],
              renderTrigger: true,
              rerender: ['metrics'],
              visibility: ({ controls }) =>
                controls?.showCumulativeColumns?.value === true,
              mapStateToProps: explore => {
                const metrics =
                  (explore?.controls?.metrics?.value as QueryFormMetric[]) ??
                  [];
                const choices = metrics.map((metric, idx) => {
                  let label: string;
                  if (typeof metric === 'string') {
                    label = metric;
                  } else {
                    const { label: metricLabel } = metric;
                    if (metricLabel) {
                      label = metricLabel;
                    } else if (
                      'metric_name' in metric &&
                      (metric as { metric_name?: string }).metric_name
                    ) {
                      label = (metric as { metric_name: string }).metric_name;
                    } else {
                      label = `Metric ${idx + 1}`;
                    }
                  }
                  // Use index as value to ensure unique matching
                  return [idx.toString(), label];
                });
                return { choices };
              },
            },
          },
        ],
        [
          {
            name: 'cumulativeColumnNames',
            config: {
              type: 'TextControl',
              label: t('Cumulative column names (JSON)'),
              default: '{}',
              renderTrigger: true,
              description: t(
                'Custom names for cumulative columns in JSON format. This is auto-populated when you rename columns in the chart.',
              ),
              visibility: ({ controls }) =>
                controls?.showCumulativeColumns?.value === true,
            },
          },
        ],
        [
          {
            name: 'customCalculatedColumns',
            config: {
              type: 'TextControl',
              label: t('Custom calculated columns (JSON)'),
              default: '[]',
              renderTrigger: true,
              description: t(
                'Add custom calculated columns using formulas. These columns are calculated on aggregated data (after grouping). ' +
                  'Format: [{"name": "Column Name", "formula": "[Metric1] - [Metric2]"}]. ' +
                  'Example: [{"name": "Variance on YTD budget", "formula": "[YTD Budget] - [Total Expense]"}, {"name": "% Spent", "formula": "([Total Expense] / [YTD Budget]) * 100"}]. ' +
                  'Formulas support: +, -, *, /, parentheses. Column names with spaces must be wrapped in brackets: [YTD Budget]. ' +
                  'Column names should match the metric verbose names as they appear in the pivot table.',
              ),
            },
          },
        ],
        [
          {
            name: 'colTotals',
            config: {
              type: 'CheckboxControl',
              label: t('Show columns total'),
              default: false,
              renderTrigger: true,
              description: t('Display column level total'),
            },
          },
        ],
        [
          {
            name: 'totalNumericRows',
            config: {
              type: 'SelectControl',
              label: t('Grand total for numeric Row columns'),
              description: t(
                'Select numeric columns from the Rows section for which a grand total sum should be shown in the totals row at the bottom.',
              ),
              multi: true,
              freeForm: false,
              clearable: true,
              default: [],
              renderTrigger: true,
              rerender: ['groupbyRows'],
              // eslint-disable-next-line arrow-body-style
              visibility: ({ controls }) => controls?.colTotals?.value === true,
              mapStateToProps: explore => ({
                choices: ensureIsArray(
                  explore?.controls?.groupbyRows?.value,
                ).map(col => {
                  let label: string;
                  if (typeof col === 'object' && col !== null) {
                    const colObj = col as {
                      label?: string;
                      sqlExpression?: string;
                    };
                    if (colObj.label) {
                      ({ label } = colObj);
                    } else if (colObj.sqlExpression) {
                      label = colObj.sqlExpression;
                    } else {
                      label = String(col);
                    }
                  } else {
                    label = String(col);
                  }
                  return [label, label];
                }),
              }),
            },
          },
        ],
        [
          {
            name: 'frozenRowColumns',
            config: {
              type: 'SelectControl',
              label: t('Freeze row columns'),
              description: t(
                'Select columns from the Rows section to freeze (sticky). ' +
                  'Frozen columns stay visible on the left while scrolling right. ' +
                  'Each selected column sticks individually when its left edge reaches the chart boundary.',
              ),
              multi: true,
              freeForm: false,
              clearable: true,
              default: [],
              renderTrigger: true,
              rerender: ['groupbyRows'],
              mapStateToProps: explore => ({
                choices: ensureIsArray(
                  explore?.controls?.groupbyRows?.value,
                ).map(col => {
                  let label: string;
                  if (typeof col === 'object' && col !== null) {
                    const colObj = col as {
                      label?: string;
                      sqlExpression?: string;
                    };
                    if (colObj.label) {
                      ({ label } = colObj);
                    } else if (colObj.sqlExpression) {
                      label = colObj.sqlExpression;
                    } else {
                      label = String(col);
                    }
                  } else {
                    label = String(col);
                  }
                  return [label, label];
                }),
              }),
            },
          },
        ],
        [
          {
            name: 'colSubTotals',
            config: {
              type: 'CheckboxControl',
              label: t('Show columns subtotal'),
              default: false,
              renderTrigger: true,
              description: t('Display column level subtotal'),
            },
          },
        ],
        [
          {
            name: 'transposePivot',
            config: {
              type: 'CheckboxControl',
              label: t('Transpose pivot'),
              default: false,
              description: t('Swap rows and columns'),
              renderTrigger: true,
            },
          },
        ],
        [
          {
            name: 'combineMetric',
            config: {
              type: 'CheckboxControl',
              label: t('Combine metrics'),
              default: false,
              description: t(
                'Display metrics side by side within each column, as ' +
                  'opposed to each column being displayed side by side for each metric.',
              ),
              renderTrigger: true,
            },
          },
        ],
      ],
    },
    {
      label: t('Options'),
      expanded: true,
      controlSetRows: [
        [
          {
            name: 'valueFormat',
            config: {
              ...sharedControls.y_axis_format,
              label: t('Value format'),
            },
          },
        ],
        ['currency_format'],
        [
          {
            name: 'date_format',
            config: {
              type: 'SelectControl',
              freeForm: true,
              label: t('Date format'),
              default: SMART_DATE_ID,
              renderTrigger: true,
              choices: D3_TIME_FORMAT_OPTIONS,
              description: t('D3 time format for datetime columns'),
            },
          },
        ],
        [
          {
            name: 'rowOrder',
            config: {
              type: 'SelectControl',
              label: t('Sort rows by'),
              default: 'key_a_to_z',
              choices: [
                // [value, label]
                ['key_a_to_z', t('key a-z')],
                ['key_z_to_a', t('key z-a')],
                ['value_a_to_z', t('value ascending')],
                ['value_z_to_a', t('value descending')],
              ],
              renderTrigger: true,
              description: (
                <>
                  <div>{t('Change order of rows.')}</div>
                  <div>{t('Available sorting modes:')}</div>
                  <ul>
                    <li>{t('By key: use row names as sorting key')}</li>
                    <li>{t('By value: use metric values as sorting key')}</li>
                  </ul>
                </>
              ),
            },
          },
        ],
        [
          {
            name: 'colOrder',
            config: {
              type: 'SelectControl',
              label: t('Sort columns by'),
              default: 'key_a_to_z',
              choices: [
                // [value, label]
                ['key_a_to_z', t('key a-z')],
                ['key_z_to_a', t('key z-a')],
                ['value_a_to_z', t('value ascending')],
                ['value_z_to_a', t('value descending')],
              ],
              renderTrigger: true,
              description: (
                <>
                  <div>{t('Change order of columns.')}</div>
                  <div>{t('Available sorting modes:')}</div>
                  <ul>
                    <li>{t('By key: use column names as sorting key')}</li>
                    <li>{t('By value: use metric values as sorting key')}</li>
                  </ul>
                </>
              ),
            },
          },
        ],
        [
          {
            name: 'rowSubtotalPosition',
            config: {
              type: 'SelectControl',
              label: t('Rows subtotal position'),
              default: false,
              choices: [
                // [value, label]
                [true, t('Top')],
                [false, t('Bottom')],
              ],
              renderTrigger: true,
              description: t('Position of row level subtotal'),
            },
          },
        ],
        [
          {
            name: 'colSubtotalPosition',
            config: {
              type: 'SelectControl',
              label: t('Columns subtotal position'),
              default: false,
              choices: [
                // [value, label]
                [true, t('Left')],
                [false, t('Right')],
              ],
              renderTrigger: true,
              description: t('Position of column level subtotal'),
            },
          },
        ],
        [
          {
            name: 'conditional_formatting',
            config: {
              type: 'ConditionalFormattingControl',
              renderTrigger: true,
              label: t('Conditional formatting'),
              description: t('Apply conditional color formatting to metrics'),
              mapStateToProps(explore, _, chart) {
                const values =
                  (explore?.controls?.metrics?.value as QueryFormMetric[]) ??
                  [];
                const verboseMap: Record<string, string> =
                  explore?.datasource?.hasOwnProperty('verbose_map')
                    ? ((explore?.datasource as Dataset)?.verbose_map as Record<
                        string,
                        string
                      >)
                    : {};
                const chartStatus = chart?.chartStatus;
                const metricColumn = values.map(value => {
                  if (typeof value === 'string') {
                    return { value, label: verboseMap[value] ?? value };
                  }
                  return { value: value.label, label: value.label };
                });
                return {
                  removeIrrelevantConditions: chartStatus === 'success',
                  columnOptions: metricColumn,
                  verboseMap,
                };
              },
            },
          },
        ],
      ],
    },
  ],
  formDataOverrides: formData => {
    const groupbyColumns = getStandardizedControls().controls.columns.filter(
      col => !ensureIsArray(formData.groupbyRows).includes(col),
    );
    getStandardizedControls().controls.columns =
      getStandardizedControls().controls.columns.filter(
        col => !groupbyColumns.includes(col),
      );
    return {
      ...formData,
      metrics: getStandardizedControls().popAllMetrics(),
      groupbyColumns,
    };
  },
};

export default config;
