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
/* eslint-disable camelcase */
import { invert } from 'lodash';
import {
  AnnotationLayer,
  AxisType,
  buildCustomFormatters,
  CategoricalColorNamespace,
  CurrencyFormatter,
  ensureIsArray,
  getCategoricalSchemeRegistry,
  tooltipHtml,
  GenericDataType,
  getCustomFormatter,
  getMetricLabel,
  getNumberFormatter,
  getXAxisLabel,
  isDefined,
  isEventAnnotationLayer,
  isFormulaAnnotationLayer,
  isIntervalAnnotationLayer,
  isPhysicalColumn,
  isTimeseriesAnnotationLayer,
  t,
  TimeseriesChartDataResponseResult,
  NumberFormats,
} from '@superset-ui/core';
import {
  extractExtraMetrics,
  getOriginalSeries,
  isDerivedSeries,
  getTimeOffset,
  SortSeriesType,
} from '@superset-ui/chart-controls';
import type { EChartsCoreOption } from 'echarts/core';
import type { LineStyleOption } from 'echarts/types/src/util/types';
import type { SeriesOption } from 'echarts';
import {
  BarValueRangeColorRule,
  EchartsTimeseriesChartProps,
  EchartsTimeseriesFormData,
  OrientationType,
  TimeseriesChartTransformedProps,
} from './types';
import { DEFAULT_FORM_DATA } from './constants';
import { ForecastSeriesEnum, ForecastValue, Refs } from '../types';
import { parseAxisBound } from '../utils/controls';
import {
  applyBarValueRangeColorsToSeries,
  isBarValueRangeColoringEligible,
} from '../utils/barValueRangeColors';
import {
  buildTimeseriesDataZoom,
  getObservationSeriesMaxDataLength,
} from '../utils/buildTimeseriesDataZoom';
import {
  calculateLowerLogTick,
  dedupSeries,
  expandMetricLabelCandidates,
  extractDataTotalValues,
  extractSeries,
  extractShowValueIndexes,
  extractTooltipKeys,
  getAxisType,
  getColtypesMapping,
  getLegendProps,
  getMinAndMaxFromBounds,
} from '../utils/series';
import {
  extractAnnotationLabels,
  getAnnotationData,
} from '../utils/annotation';
import {
  extractForecastSeriesContext,
  extractForecastSeriesContexts,
  extractForecastValuesFromTooltipParams,
  formatForecastTooltipSeries,
  rebaseForecastDatum,
} from '../utils/forecast';
import { convertInteger } from '../utils/convertInteger';
import { defaultGrid, defaultYAxis } from '../defaults';
import {
  getBaselineSeriesForStream,
  getPadding,
  transformEventAnnotation,
  transformFormulaAnnotation,
  transformIntervalAnnotation,
  transformSeries,
  transformTimeseriesAnnotation,
} from './transformers';
import {
  StackControlsValue,
  TIMEGRAIN_TO_TIMESTAMP,
  TIMESERIES_CONSTANTS,
} from '../constants';
import { getDefaultTooltip } from '../utils/tooltip';
import {
  getPercentFormatter,
  getTooltipTimeFormatter,
  getXAxisFormatter,
} from '../utils/formatters';

export default function transformProps(
  chartProps: EchartsTimeseriesChartProps,
): TimeseriesChartTransformedProps {
  const {
    width,
    height,
    filterState,
    legendState,
    formData,
    hooks,
    queriesData,
    datasource,
    theme,
    inContextMenu,
    emitCrossFilters,
  } = chartProps;

  let focusedSeries: string | null = null;

  const {
    verboseMap = {},
    columnFormats = {},
    currencyFormats = {},
  } = datasource;
  const [queryData] = queriesData;
  const { data = [], label_map = {} } =
    queryData as TimeseriesChartDataResponseResult;

  const dataTypes = getColtypesMapping(queryData);
  const annotationData = getAnnotationData(chartProps);

  /** ChartProps.formData keys are camelCase; these overlap snake_case slice fields */
  type FormDataWithSliceCamel = EchartsTimeseriesFormData & {
    barValueRangeColorsEnabled?: boolean;
    barValueRangeColors?: BarValueRangeColorRule[];
    dataZoomVisibleCategories?: number | null;
    dataZoomStartOffset?: number | null;
    dataZoomOffsetEnabled?: boolean;
    sortSeriesType?: SortSeriesType;
    sortSeriesAscending?: boolean;
    allowDashboardBarOrder?: boolean;
    dashboardBarOrderMode?: SortSeriesType | null;
    dashboardBarOrderAscending?: boolean | null;
  };
  const formDataSliceCamel = formData as FormDataWithSliceCamel;

  const {
    area,
    annotationLayers,
    colorScheme,
    contributionMode,
    forecastEnabled,
    groupby,
    legendOrientation,
    legendType,
    legendMargin,
    logAxis,
    markerEnabled,
    markerSize,
    metrics,
    minorSplitLine,
    minorTicks,
    onlyTotal,
    opacity,
    orientation,
    percentageThreshold,
    richTooltip,
    seriesType,
    showLegend,
    showValue,
    sliceId,
    sortSeriesType,
    sortSeriesAscending,
    timeGrainSqla,
    timeCompare,
    stack,
    tooltipTimeFormat,
    tooltipSortByMetric,
    showTooltipTotal,
    showTooltipPercentage,
    truncateXAxis,
    truncateYAxis,
    xAxis: xAxisOrig,
    xAxisBounds,
    xAxisForceCategorical,
    xAxisLabelRotation,
    xAxisSortSeries,
    xAxisSortSeriesAscending,
    xAxisTimeFormat,
    xAxisTitle,
    xAxisTitleMargin,
    yAxisBounds,
    yAxisFormat,
    currencyFormat,
    yAxisTitle,
    yAxisTitleMargin,
    yAxisTitlePosition,
    zoomable,
    tooltip_number_format,
    tooltip_suffix,
    graph_value_format,
    graph_value_suffix,
    bar_value_range_colors_enabled,
    bar_value_range_colors,
    data_zoom_visible_categories,
    data_zoom_start_offset,
    data_zoom_offset_enabled,
    allow_dashboard_bar_order,
    custom_label_colors,
  }: EchartsTimeseriesFormData = {
    ...DEFAULT_FORM_DATA,
    ...formData,
    custom_label_colors:
      formData.custom_label_colors ??
      (formData as any).customLabelColors ??
      chartProps.rawFormData?.custom_label_colors ??
      (chartProps.rawFormData as any)?.customLabelColors ??
      formData.label_colors ??
      (formData as any).labelColors ??
      chartProps.rawFormData?.label_colors ??
      (chartProps.rawFormData as any)?.labelColors,
    // Also check rawFormData as fallback
    tooltip_number_format:
      formData.tooltip_number_format ??
      chartProps.rawFormData?.tooltip_number_format,
    tooltip_suffix:
      formData.tooltip_suffix ?? chartProps.rawFormData?.tooltip_suffix,
    graph_value_format:
      formData.graph_value_format ?? chartProps.rawFormData?.graph_value_format,
    graph_value_suffix:
      formData.graph_value_suffix ?? chartProps.rawFormData?.graph_value_suffix,
    // ChartProps.formData is camelCase; snake_case keys on DEFAULT would otherwise win.
    bar_value_range_colors_enabled:
      formDataSliceCamel.barValueRangeColorsEnabled ??
      formData.bar_value_range_colors_enabled ??
      chartProps.rawFormData?.bar_value_range_colors_enabled,
    bar_value_range_colors:
      formDataSliceCamel.barValueRangeColors ??
      formData.bar_value_range_colors ??
      chartProps.rawFormData?.bar_value_range_colors,
    data_zoom_visible_categories:
      formDataSliceCamel.dataZoomVisibleCategories ??
      formData.data_zoom_visible_categories ??
      chartProps.rawFormData?.data_zoom_visible_categories,
    data_zoom_start_offset:
      formDataSliceCamel.dataZoomStartOffset ??
      formData.data_zoom_start_offset ??
      chartProps.rawFormData?.data_zoom_start_offset,
    data_zoom_offset_enabled:
      formDataSliceCamel.dataZoomOffsetEnabled ??
      formData.data_zoom_offset_enabled ??
      chartProps.rawFormData?.data_zoom_offset_enabled,
    // Control name is sort_series_type (snake); destructuring uses camelCase like other slice fields.
    sortSeriesType:
      formDataSliceCamel.sortSeriesType ??
      formData.sort_series_type ??
      chartProps.rawFormData?.sort_series_type ??
      DEFAULT_FORM_DATA.sort_series_type,
    sortSeriesAscending:
      formDataSliceCamel.sortSeriesAscending ??
      formData.sort_series_ascending ??
      chartProps.rawFormData?.sort_series_ascending ??
      DEFAULT_FORM_DATA.sort_series_ascending,
    allow_dashboard_bar_order:
      formDataSliceCamel.allowDashboardBarOrder ??
      formData.allow_dashboard_bar_order ??
      chartProps.rawFormData?.allow_dashboard_bar_order ??
      DEFAULT_FORM_DATA.allow_dashboard_bar_order,
  };
  const refs: Refs = {};
  const groupBy = ensureIsArray(groupby);
  const labelMap: { [key: string]: string[] } = Object.entries(
    label_map,
  ).reduce((acc, entry) => {
    if (
      entry[1].length > groupBy.length &&
      Array.isArray(timeCompare) &&
      timeCompare.includes(entry[1][0])
    ) {
      entry[1].shift();
    }
    return { ...acc, [entry[0]]: entry[1] };
  }, {});
  // Prefer rawFormData.color_scheme so the chart always uses the current UI selection (Explore + Dashboard)
  const requestedScheme =
    (chartProps.rawFormData?.color_scheme as string) ??
    colorScheme ??
    getCategoricalSchemeRegistry().getDefaultKey();
  const registry = getCategoricalSchemeRegistry();
  const schemeExists = !!registry.get(requestedScheme);
  const effectiveColorScheme = schemeExists
    ? requestedScheme
    : registry.getDefaultKey() ?? '';
  const rawFormData = chartProps.rawFormData || {};
  const useChartNamespace =
    rawFormData.dashboardId != null &&
    rawFormData.slice_id != null &&
    rawFormData.color_scheme != null &&
    rawFormData.color_scheme !== '';
  const colorNamespace = useChartNamespace
    ? `dashboard-chart-${rawFormData.slice_id}`
    : undefined;
  const colorScale = CategoricalColorNamespace.getScale(
    effectiveColorScheme as string,
    colorNamespace,
  );

  const rawLabelColors = custom_label_colors || {};
  const labelColorOrder: string[] = Array.isArray(rawLabelColors)
    ? rawLabelColors.map(r => r.label).filter(Boolean)
    : Object.keys(rawLabelColors);

  const labelColorMap: Record<string, string> = Array.isArray(rawLabelColors)
    ? rawLabelColors.reduce(
        (acc, r) => (r.label ? { ...acc, [r.label]: r.color } : acc),
        {},
      )
    : rawLabelColors;

  if (labelColorMap) {
    Object.entries(labelColorMap).forEach(([label, color]) => {
      colorScale.setColor(label, color as string);
      CategoricalColorNamespace.getNamespace(colorNamespace).setColor(
        label,
        color as string,
      );
    });
  }
  const rebasedData = rebaseForecastDatum(data, verboseMap);
  let xAxisLabel = getXAxisLabel(chartProps.rawFormData) as string;
  if (
    isPhysicalColumn(chartProps.rawFormData?.x_axis) &&
    isDefined(verboseMap[xAxisLabel])
  ) {
    xAxisLabel = verboseMap[xAxisLabel];
  }
  const isHorizontal = orientation === OrientationType.Horizontal;
  const { totalStackedValues, thresholdValues } = extractDataTotalValues(
    rebasedData,
    {
      stack,
      percentageThreshold,
      xAxisCol: xAxisLabel,
      legendState,
    },
  );
  const extraMetricLabels = extractExtraMetrics(chartProps.rawFormData).map(
    getMetricLabel,
  );

  const controlPanelMetricCandidates = expandMetricLabelCandidates(
    ensureIsArray(metrics),
    verboseMap,
  );

  const metricCount = ensureIsArray(metrics).length;
  /**
   * Grouped (non-stacked) bar + several metrics: many slices still persist
   * `sort_series_type: sum` (historical default), which orders legend/bars by total value
   * instead of the Metrics list. Prefer control-panel order for this layout.
   */
  const useControlPanelOrderForGroupedBar =
    seriesType === 'bar' &&
    !stack &&
    metricCount > 1 &&
    sortSeriesType === SortSeriesType.Sum;
  const seriesSortType = useControlPanelOrderForGroupedBar
    ? SortSeriesType.ControlPanel
    : sortSeriesType;

  const isMultiSeries = groupBy.length || metrics?.length > 1;

  const dashboardBarOrderMode =
    formDataSliceCamel.dashboardBarOrderMode ??
    formData.dashboard_bar_order_mode ??
    (rawFormData as { dashboard_bar_order_mode?: SortSeriesType | null })
      .dashboard_bar_order_mode;
  const dashboardBarOrderAscending =
    formDataSliceCamel.dashboardBarOrderAscending ??
    formData.dashboard_bar_order_ascending ??
    (rawFormData as { dashboard_bar_order_ascending?: boolean | null })
      .dashboard_bar_order_ascending;

  const dashboardCategorySortModes: SortSeriesType[] = [
    SortSeriesType.Name,
    SortSeriesType.Sum,
    SortSeriesType.Min,
    SortSeriesType.Max,
    SortSeriesType.Avg,
  ];
  const hasDashboardBarCategorySort =
    seriesType === 'bar' &&
    Boolean(allow_dashboard_bar_order) &&
    dashboardBarOrderMode != null &&
    dashboardCategorySortModes.includes(
      dashboardBarOrderMode as SortSeriesType,
    );

  let effectiveXAxisSortSeries: SortSeriesType | undefined;
  let effectiveXAxisSortSeriesAscending: boolean | undefined;
  if (hasDashboardBarCategorySort) {
    effectiveXAxisSortSeries = dashboardBarOrderMode as SortSeriesType;
    effectiveXAxisSortSeriesAscending = dashboardBarOrderAscending !== false;
  } else if (isMultiSeries) {
    effectiveXAxisSortSeries = xAxisSortSeries;
    effectiveXAxisSortSeriesAscending = xAxisSortSeriesAscending;
  }

  const [rawSeries, sortedTotalValues, minPositiveValue] = extractSeries(
    rebasedData,
    {
      fillNeighborValue: stack && !forecastEnabled ? 0 : undefined,
      xAxis: xAxisLabel,
      extraMetricLabels,
      stack,
      totalStackedValues,
      isHorizontal,
      sortSeriesType: seriesSortType,
      sortSeriesAscending,
      metricsLabelOrder:
        seriesSortType === SortSeriesType.ControlPanel
          ? controlPanelMetricCandidates
          : undefined,
      xAxisSortSeries: effectiveXAxisSortSeries,
      xAxisSortSeriesAscending: effectiveXAxisSortSeriesAscending,
    },
  );

  // If custom label colors are defined, use their order to sort the series.
  // This ensures the legend, tooltip, and chart segments follow the user-defined sequence.
  if (labelColorOrder.length > 0) {
    rawSeries.sort((a, b) => {
      const nameA = String(a.name || '');
      const nameB = String(b.name || '');
      const indexA = labelColorOrder.indexOf(nameA);
      const indexB = labelColorOrder.indexOf(nameB);

      if (indexA !== -1 && indexB !== -1) return indexA - indexB;
      if (indexA !== -1) return -1;
      if (indexB !== -1) return 1;
      return 0;
    });
  }
  const categoryCount = getObservationSeriesMaxDataLength(
    rawSeries as SeriesOption[],
  );
  const dataZoomOffsetEnabled = data_zoom_offset_enabled !== false;
  const effectiveDataZoomVisibleCategories = dataZoomOffsetEnabled
    ? data_zoom_visible_categories
    : null;
  const effectiveDataZoomStartOffset = dataZoomOffsetEnabled
    ? data_zoom_start_offset
    : null;
  const showValueIndexes = extractShowValueIndexes(
    labelColorOrder.length > 0 && stack ? [...rawSeries].reverse() : rawSeries,
    {
      stack,
      onlyTotal,
      isHorizontal,
      legendState,
    },
  );
  const seriesContexts = extractForecastSeriesContexts(
    rawSeries.map(series => series.name as string),
  );
  const isAreaExpand = stack === StackControlsValue.Expand;
  const xAxisDataType = dataTypes?.[xAxisLabel] ?? dataTypes?.[xAxisOrig];

  const xAxisType = getAxisType(stack, xAxisForceCategorical, xAxisDataType);
  const series: SeriesOption[] = [];

  const forcePercentFormatter = Boolean(contributionMode || isAreaExpand);
  const percentFormatter = forcePercentFormatter
    ? getPercentFormatter(yAxisFormat)
    : getPercentFormatter(NumberFormats.PERCENT_2_POINT);
  const defaultFormatter = currencyFormat?.symbol
    ? new CurrencyFormatter({ d3Format: yAxisFormat, currency: currencyFormat })
    : getNumberFormatter(yAxisFormat);
  const customFormatters = buildCustomFormatters(
    metrics,
    currencyFormats,
    columnFormats,
    yAxisFormat,
    currencyFormat,
  );

  // Create tooltip number formatter
  const tooltipNumberFormatter = tooltip_number_format?.trim()
    ? getNumberFormatter(tooltip_number_format)
    : forcePercentFormatter
      ? percentFormatter
      : getCustomFormatter(customFormatters, metrics) ?? defaultFormatter;

  // Create graph value formatter (for axis labels and data point labels)
  const graphValueFormatter = graph_value_format?.trim()
    ? getNumberFormatter(graph_value_format)
    : forcePercentFormatter
      ? percentFormatter
      : defaultFormatter;

  const graphValueSuffix = graph_value_suffix?.trim() || '';

  const array = ensureIsArray(chartProps.rawFormData?.time_compare);
  const inverted = invert(verboseMap);

  const offsetLineWidths: Record<string, number> = {};

  rawSeries.forEach(entry => {
    const derivedSeries = isDerivedSeries(entry, chartProps.rawFormData);
    const lineStyle: LineStyleOption = {};
    if (derivedSeries) {
      const offset = getTimeOffset(
        entry,
        ensureIsArray(chartProps.rawFormData?.time_compare),
      )!;
      if (!offsetLineWidths[offset]) {
        offsetLineWidths[offset] = Object.keys(offsetLineWidths).length + 1;
      }
      lineStyle.type = 'dashed';
      lineStyle.width = offsetLineWidths[offset];
    }

    const entryName = String(entry.name || '');
    const seriesName = inverted[entryName] || entryName;
    const colorScaleKey = getOriginalSeries(seriesName, array);

    const transformedSeries = transformSeries(
      entry,
      colorScale,
      colorScaleKey,
      {
        area,
        connectNulls: derivedSeries,
        filterState,
        seriesContexts,
        markerEnabled,
        markerSize,
        areaOpacity: opacity,
        seriesType,
        legendState,
        stack,
        formatter: graphValueFormatter,
        labelFormatter: tooltipNumberFormatter,
        formatterSuffix: graphValueSuffix,
        showValue,
        onlyTotal,
        totalStackedValues: sortedTotalValues,
        showValueIndexes,
        thresholdValues,
        richTooltip,
        sliceId,
        isHorizontal,
        lineStyle,
        timeCompare: array,
        theme,
      },
    );
    if (transformedSeries) {
      if (stack === StackControlsValue.Stream) {
        // bug in Echarts - `stackStrategy: 'all'` doesn't work with nulls, so we cast them to 0
        series.push({
          ...transformedSeries,
          data: (transformedSeries.data as any).map(
            (row: [string | number, number]) => [row[0], row[1] ?? 0],
          ),
        });
      } else {
        series.push(transformedSeries);
      }
    }
  });

  if (stack === StackControlsValue.Stream) {
    const baselineSeries = getBaselineSeriesForStream(
      series.map(entry => entry.data) as [string | number, number][][],
      seriesType,
    );

    series.unshift(baselineSeries);
  }

  const barValueRangeColoringActive =
    bar_value_range_colors_enabled &&
    Boolean(bar_value_range_colors?.length) &&
    seriesType === 'bar' &&
    isBarValueRangeColoringEligible(stack, metrics);

  if (barValueRangeColoringActive) {
    const rules = bar_value_range_colors!.slice(0, 10);
    const fallbackColor = theme?.colors?.grayscale?.light2 ?? '#e0e0e0';
    for (let i = 0; i < series.length; i += 1) {
      const s = series[i];
      if (s.type === 'bar') {
        series[i] = applyBarValueRangeColorsToSeries(s, rules, isHorizontal, {
          fallbackColor,
        });
      }
    }
  }

  const finalSeriesList =
    labelColorOrder.length > 0 && stack ? [...series].reverse() : series;
  const selectedValues = (filterState.selectedValues || []).reduce(
    (acc: Record<string, number>, selectedValue: string) => {
      const index = finalSeriesList.findIndex(
        ({ name }) => name === selectedValue,
      );
      return {
        ...acc,
        [index]: selectedValue,
      };
    },
    {},
  );

  annotationLayers
    .filter((layer: AnnotationLayer) => layer.show)
    .forEach((layer: AnnotationLayer) => {
      if (isFormulaAnnotationLayer(layer))
        series.push(
          transformFormulaAnnotation(
            layer,
            data,
            xAxisLabel,
            xAxisType,
            colorScale,
            sliceId,
            orientation,
          ),
        );
      else if (isIntervalAnnotationLayer(layer)) {
        series.push(
          ...transformIntervalAnnotation(
            layer,
            data,
            annotationData,
            colorScale,
            theme,
            sliceId,
            orientation,
          ),
        );
      } else if (isEventAnnotationLayer(layer)) {
        series.push(
          ...transformEventAnnotation(
            layer,
            data,
            annotationData,
            colorScale,
            theme,
            sliceId,
            orientation,
          ),
        );
      } else if (isTimeseriesAnnotationLayer(layer)) {
        series.push(
          ...transformTimeseriesAnnotation(
            layer,
            markerSize,
            data,
            annotationData,
            colorScale,
            sliceId,
            orientation,
          ),
        );
      }
    });

  // axis bounds need to be parsed to replace incompatible values with undefined
  const [xAxisMin, xAxisMax] = (xAxisBounds || []).map(parseAxisBound);
  let [yAxisMin, yAxisMax] = (yAxisBounds || []).map(parseAxisBound);

  // default to 0-100% range when doing row-level contribution chart
  if ((contributionMode === 'row' || isAreaExpand) && stack) {
    if (yAxisMin === undefined) yAxisMin = 0;
    if (yAxisMax === undefined) yAxisMax = 1;
  } else if (
    logAxis &&
    yAxisMin === undefined &&
    minPositiveValue !== undefined
  ) {
    yAxisMin = calculateLowerLogTick(minPositiveValue);
  }

  const tooltipFormatter =
    xAxisDataType === GenericDataType.Temporal
      ? getTooltipTimeFormatter(tooltipTimeFormat)
      : String;
  const xAxisFormatter =
    xAxisDataType === GenericDataType.Temporal
      ? getXAxisFormatter(xAxisTimeFormat)
      : String;

  const {
    setDataMask = () => {},
    setControlValue = () => {},
    onContextMenu,
    onLegendStateChanged,
  } = hooks;

  const addYAxisLabelOffset = !!yAxisTitle;
  const addXAxisLabelOffset = !!xAxisTitle;
  const padding = getPadding(
    showLegend,
    legendOrientation,
    addYAxisLabelOffset,
    zoomable,
    legendMargin,
    addXAxisLabelOffset,
    yAxisTitlePosition,
    convertInteger(yAxisTitleMargin),
    convertInteger(xAxisTitleMargin),
    isHorizontal,
  );

  const legendData = rawSeries
    .filter(
      entry =>
        extractForecastSeriesContext(entry.name || '').type ===
        ForecastSeriesEnum.Observation,
    )
    .map(entry => entry.name || '')
    .concat(extractAnnotationLabels(annotationLayers, annotationData));

  let xAxis: any = {
    type: xAxisType,
    name: xAxisTitle,
    nameGap: convertInteger(xAxisTitleMargin),
    nameLocation: 'middle',
    axisLabel: {
      hideOverlap: true,
      formatter: xAxisFormatter,
      rotate: xAxisLabelRotation,
    },
    minorTick: { show: minorTicks },
    minInterval:
      xAxisType === AxisType.Time && timeGrainSqla
        ? TIMEGRAIN_TO_TIMESTAMP[
            timeGrainSqla as keyof typeof TIMEGRAIN_TO_TIMESTAMP
          ]
        : 0,
    ...getMinAndMaxFromBounds(
      xAxisType,
      truncateXAxis,
      xAxisMin,
      xAxisMax,
      seriesType,
    ),
  };

  let yAxis: any = {
    ...defaultYAxis,
    type: logAxis ? AxisType.Log : AxisType.Value,
    min: yAxisMin,
    max: yAxisMax,
    minorTick: { show: minorTicks },
    minorSplitLine: { show: minorSplitLine },
    axisLabel: {
      formatter: (value: number) =>
        graphValueFormatter.format(value) + graphValueSuffix,
    },
    scale: truncateYAxis,
    name: yAxisTitle,
    nameGap: convertInteger(yAxisTitleMargin),
    nameLocation: yAxisTitlePosition === 'Left' ? 'middle' : 'end',
  };

  if (isHorizontal) {
    [xAxis, yAxis] = [yAxis, xAxis];
    [padding.bottom, padding.left] = [padding.left, padding.bottom];
  }

  const echartOptions: EChartsCoreOption = {
    useUTC: true,
    grid: {
      ...defaultGrid,
      ...padding,
    },
    xAxis,
    yAxis,
    tooltip: {
      ...getDefaultTooltip(refs),
      show: !inContextMenu,
      trigger: richTooltip ? 'axis' : 'item',
      formatter: (params: any) => {
        const [xIndex, yIndex] = isHorizontal ? [1, 0] : [0, 1];
        const xValue: number = richTooltip
          ? params[0].value[xIndex]
          : params.value[xIndex];
        const forecastValue: any[] = richTooltip ? params : [params];
        const sortedKeys = extractTooltipKeys(
          forecastValue,
          yIndex,
          richTooltip,
          tooltipSortByMetric,
        );
        const forecastValues: Record<string, ForecastValue> =
          extractForecastValuesFromTooltipParams(forecastValue, isHorizontal);

        const isForecast = Object.values(forecastValues).some(
          value =>
            value.forecastTrend || value.forecastLower || value.forecastUpper,
        );

        const formatter = tooltipNumberFormatter;
        const suffix = tooltip_suffix?.trim() || '';

        const rows: string[][] = [];
        const total = Object.values(forecastValues).reduce(
          (acc, value) =>
            value.observation !== undefined ? acc + value.observation : acc,
          0,
        );
        const allowTotal = Boolean(isMultiSeries) && richTooltip && !isForecast;
        const showPercentage =
          allowTotal && !forcePercentFormatter && showTooltipPercentage;
        const keys = Object.keys(forecastValues);
        let focusedRow;
        sortedKeys
          .filter(key => keys.includes(key))
          .forEach(key => {
            const value = forecastValues[key];
            if (value.observation === 0 && stack) {
              return;
            }
            const formattedValue = formatForecastTooltipSeries({
              ...value,
              seriesName: key,
              formatter,
            });
            // Apply suffix to the value (second element)
            // formattedValue is [name, value] where value is a string
            if (formattedValue.length > 1 && suffix) {
              const currentValue = formattedValue[1] || '';
              formattedValue[1] = currentValue + suffix;
            }
            const row = formattedValue;
            if (showPercentage && value.observation !== undefined) {
              row.push(
                percentFormatter.format(value.observation / (total || 1)),
              );
            }
            rows.push(row);
            if (key === focusedSeries) {
              focusedRow = rows.length - 1;
            }
          });
        if (stack) {
          rows.reverse();
          if (focusedRow !== undefined) {
            focusedRow = rows.length - focusedRow - 1;
          }
        }
        if (allowTotal && showTooltipTotal) {
          const totalRow = ['Total', formatter.format(total) + suffix];
          if (showPercentage) {
            totalRow.push(percentFormatter.format(1));
          }
          rows.push(totalRow);
        }
        return tooltipHtml(rows, tooltipFormatter(xValue), focusedRow);
      },
    },
    legend: {
      ...getLegendProps(
        legendType,
        legendOrientation,
        showLegend,
        theme,
        zoomable,
        legendState,
      ),
      data: legendData as string[],
    },
    series: dedupSeries(
      labelColorOrder.length > 0 && stack ? [...series].reverse() : series,
    ),
    toolbox: {
      show: zoomable,
      top: TIMESERIES_CONSTANTS.toolboxTop,
      right: TIMESERIES_CONSTANTS.toolboxRight,
      feature: {
        dataZoom: {
          ...(stack ? { yAxisIndex: false } : {}), // disable y-axis zoom for stacked charts
          title: {
            zoom: t('zoom area'),
            back: t('restore zoom'),
          },
        },
      },
    },
    dataZoom: buildTimeseriesDataZoom({
      zoomable,
      isHorizontal,
      categoryCount,
      visibleCategories: effectiveDataZoomVisibleCategories,
      startOffset: effectiveDataZoomStartOffset,
    }),
  };

  const onFocusedSeries = (seriesName: string | null) => {
    focusedSeries = seriesName;
  };

  return {
    echartOptions,
    emitCrossFilters,
    formData,
    groupby: groupBy,
    height,
    labelMap,
    selectedValues,
    setDataMask,
    setControlValue,
    width,
    legendData,
    onContextMenu,
    onLegendStateChanged,
    onFocusedSeries,
    xValueFormatter: tooltipFormatter,
    xAxis: {
      label: xAxisLabel,
      type: xAxisType,
    },
    refs,
    coltypeMapping: dataTypes,
  };
}
