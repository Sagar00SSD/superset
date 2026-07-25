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
  QueryFormMetric,
  CategoricalColorNamespace,
  CategoricalColorScale,
  DataRecord,
  getMetricLabel,
  getColumnLabel,
  getValueFormatter,
  tooltipHtml,
} from '@superset-ui/core';
import type { EChartsCoreOption } from 'echarts/core';
import type { GaugeSeriesOption } from 'echarts/charts';
import type { GaugeDataItemOption } from 'echarts/types/src/chart/gauge/GaugeSeries';
import type { CallbackDataParams } from 'echarts/types/src/util/types';
import { range } from 'lodash';
import { parseNumbersList } from '../utils/controls';
import {
  DEFAULT_FORM_DATA as DEFAULT_GAUGE_FORM_DATA,
  EchartsGaugeFormData,
  AxisTickLineStyle,
  GaugeChartTransformedProps,
  EchartsGaugeChartProps,
} from './types';
import {
  defaultGaugeSeriesOption,
  INTERVAL_GAUGE_SERIES_OPTION,
  OFFSETS,
  FONT_SIZE_MULTIPLIERS,
} from './constants';
import { OpacityEnum } from '../constants';
import { getDefaultTooltip } from '../utils/tooltip';
import { Refs } from '../types';
import { getColtypesMapping } from '../utils/series';

/**
 * Interprets user input as breakpoints and returns ECharts axisLine color segments.
 * User breakpoints e.g. "0,40,60,70" with MIN=-100, MAX=100 produce intervals:
 * MIN-0, 0-40, 40-60, 60-70, 70-MAX (so N breakpoints → N+1 intervals).
 */
export const getIntervalBoundsAndColors = (
  intervals: string,
  intervalColorIndices: string,
  colorFn: CategoricalColorScale,
  min: number,
  max: number,
): Array<[number, string]> => {
  let breakpoints: number[];
  let intervalColorIndicesArray: number[];
  try {
    breakpoints = parseNumbersList(intervals, ',');
    intervalColorIndicesArray = parseNumbersList(intervalColorIndices, ',');
  } catch (error) {
    breakpoints = [];
    intervalColorIndicesArray = [];
  }

  if (breakpoints.length === 0) {
    return [];
  }

  const rangeSpan = max - min;
  if (rangeSpan <= 0) {
    return [];
  }

  // Sort breakpoints so intervals are in order
  breakpoints = [...breakpoints].sort((a, b) => a - b);

  // N breakpoints → N+1 intervals (MIN-b1, b1-b2, ..., bN-MAX). Normalized end position for each.
  const normalizedEnds = breakpoints.map(b => (b - min) / rangeSpan);
  if (breakpoints[breakpoints.length - 1] < max) {
    normalizedEnds.push(1); // last interval ends at MAX
  }

  const intervalColors = intervalColorIndicesArray.map(
    ind => colorFn.colors[(ind - 1) % colorFn.colors.length],
  );

  return normalizedEnds.map((val, idx) => {
    const color =
      intervalColors[idx] ?? colorFn.colors[idx % colorFn.colors.length];
    return [val, color];
  });
};

const calculateAxisLineWidth = (
  data: DataRecord[],
  fontSize: number,
  overlap: boolean,
): number => (overlap ? fontSize : data.length * fontSize);

const calculateMin = (data: GaugeDataItemOption[]) =>
  2 * Math.min(...data.map(d => d.value as number).concat([0]));

const calculateMax = (data: GaugeDataItemOption[]) =>
  2 * Math.max(...data.map(d => d.value as number).concat([0]));

export default function transformProps(
  chartProps: EchartsGaugeChartProps,
): GaugeChartTransformedProps {
  const {
    width,
    height,
    formData,
    queriesData,
    hooks,
    filterState,
    theme,
    emitCrossFilters,
    datasource,
  } = chartProps;

  const gaugeSeriesOptions = defaultGaugeSeriesOption(theme);
  const {
    verboseMap = {},
    currencyFormats = {},
    columnFormats = {},
  } = datasource;
  const {
    groupby,
    metric,
    minVal,
    maxVal,
    colorScheme,
    fontSize,
    numberFormat,
    currencyFormat,
    animation,
    showProgress,
    overlap,
    roundCap,
    showAxisTick,
    showSplitLine,
    splitNumber,
    startAngle,
    endAngle,
    showPointer,
    intervals,
    intervalColorIndices,
    intervalLabels = '',
    showIntervalLegend = true,
    valueFormatter,
    sliceId,
  }: EchartsGaugeFormData = { ...DEFAULT_GAUGE_FORM_DATA, ...formData };
  const refs: Refs = {};
  const data = (queriesData[0]?.data || []) as DataRecord[];
  const coltypeMapping = getColtypesMapping(queriesData[0]);
  const numberFormatter = getValueFormatter(
    metric,
    currencyFormats,
    columnFormats,
    numberFormat,
    currencyFormat,
  );
  const rawFormData = chartProps.rawFormData || {};
  const useChartNamespace =
    rawFormData.dashboardId != null &&
    rawFormData.slice_id != null &&
    rawFormData.color_scheme != null &&
    rawFormData.color_scheme !== '';
  const colorNamespace = useChartNamespace
    ? `dashboard-chart-${rawFormData.slice_id}`
    : undefined;
  const colorFn = CategoricalColorNamespace.getScale(
    colorScheme as string,
    colorNamespace,
  );
  const axisLineWidth = calculateAxisLineWidth(data, fontSize, overlap);
  const groupbyLabels = groupby.map(getColumnLabel);
  const formatValue = (value: number) =>
    valueFormatter.replace('{value}', numberFormatter(value));
  const axisTickLength = FONT_SIZE_MULTIPLIERS.axisTickLength * fontSize;
  const splitLineLength = FONT_SIZE_MULTIPLIERS.splitLineLength * fontSize;
  const titleOffsetFromTitle =
    FONT_SIZE_MULTIPLIERS.titleOffsetFromTitle * fontSize;
  const detailOffsetFromTitle =
    FONT_SIZE_MULTIPLIERS.detailOffsetFromTitle * fontSize;
  const columnsLabelMap = new Map<string, string[]>();
  const metricLabel = getMetricLabel(metric as QueryFormMetric);

  const transformedData: GaugeDataItemOption[] = data.map(
    (data_point, index) => {
      const name = groupbyLabels
        .map(column => `${verboseMap[column] || column}: ${data_point[column]}`)
        .join(', ');
      const colorLabel = groupbyLabels.map(col => data_point[col] as string);
      columnsLabelMap.set(
        name,
        groupbyLabels.map(col => data_point[col] as string),
      );
      let item: GaugeDataItemOption = {
        value: data_point[metricLabel] as number,
        name,
        itemStyle: {
          color: colorFn(colorLabel, sliceId),
        },
        title: {
          offsetCenter: [
            '0%',
            `${index * titleOffsetFromTitle + OFFSETS.titleFromCenter}%`,
          ],
          fontSize,
        },
        detail: {
          offsetCenter: [
            '0%',
            `${
              index * titleOffsetFromTitle +
              OFFSETS.titleFromCenter +
              detailOffsetFromTitle
            }%`,
          ],
          fontSize: FONT_SIZE_MULTIPLIERS.detailFontSize * fontSize,
        },
      };
      if (
        filterState.selectedValues &&
        !filterState.selectedValues.includes(name)
      ) {
        item = {
          ...item,
          itemStyle: {
            color: colorFn(index, sliceId),
            opacity: OpacityEnum.SemiTransparent,
          },
          detail: {
            show: false,
          },
          title: {
            show: false,
          },
        };
      }
      return item;
    },
  );

  const { setDataMask = () => {}, onContextMenu } = hooks;

  const min = minVal ?? calculateMin(transformedData);
  const max = maxVal ?? calculateMax(transformedData);
  const axisLabels = range(min, max, (max - min) / splitNumber);
  const axisLabelLength = Math.max(
    ...axisLabels.map(label => numberFormatter(label).length).concat([1]),
  );
  const intervalBoundsAndColors = getIntervalBoundsAndColors(
    intervals,
    intervalColorIndices,
    colorFn,
    min,
    max,
  );
  const splitLineDistance =
    axisLineWidth + splitLineLength + OFFSETS.ticksFromLine;
  const axisLabelDistance =
    FONT_SIZE_MULTIPLIERS.axisLabelDistance *
      fontSize *
      FONT_SIZE_MULTIPLIERS.axisLabelLength *
      axisLabelLength +
    (showSplitLine ? splitLineLength : 0) +
    (showAxisTick ? axisTickLength : 0) +
    OFFSETS.ticksFromLine -
    axisLineWidth;
  const axisTickDistance =
    axisLineWidth + axisTickLength + OFFSETS.ticksFromLine;

  // When interval bounds/colors are set, hide progress so the arc shows full
  // segment colors (MIN to bound1, bound1 to bound2, …) instead of filling only up to the needle.
  const progress = {
    show: intervalBoundsAndColors.length > 0 ? false : showProgress,
    overlap,
    roundCap,
    width: fontSize,
  };
  const splitLine = {
    show: showSplitLine,
    distance: -splitLineDistance,
    length: splitLineLength,
    lineStyle: {
      width: FONT_SIZE_MULTIPLIERS.splitLineWidth * fontSize,
      color: gaugeSeriesOptions.splitLine?.lineStyle?.color,
    },
  };
  const axisLine = {
    roundCap,
    lineStyle: {
      width: axisLineWidth,
      color: gaugeSeriesOptions.axisLine?.lineStyle?.color,
    },
  };
  const axisLabel = {
    distance: -axisLabelDistance,
    fontSize,
    formatter: numberFormatter,
    color: gaugeSeriesOptions.axisLabel?.color,
  };
  const axisTick = {
    show: showAxisTick,
    distance: -axisTickDistance,
    length: axisTickLength,
    lineStyle: gaugeSeriesOptions.axisTick?.lineStyle as AxisTickLineStyle,
  };
  const detail = {
    valueAnimation: animation,
    formatter: (value: number) => formatValue(value),
    color: gaugeSeriesOptions.detail?.color,
  };
  const tooltip = {
    ...getDefaultTooltip(refs),
    formatter: (params: CallbackDataParams) => {
      const { name, value } = params;
      return tooltipHtml([[metricLabel, formatValue(value as number)]], name);
    },
  };

  let pointer;
  if (intervalBoundsAndColors.length) {
    splitLine.lineStyle.color =
      INTERVAL_GAUGE_SERIES_OPTION.splitLine?.lineStyle?.color;
    axisTick.lineStyle.color = INTERVAL_GAUGE_SERIES_OPTION?.axisTick?.lineStyle
      ?.color as string;
    axisLabel.color = INTERVAL_GAUGE_SERIES_OPTION.axisLabel?.color;
    axisLine.lineStyle.color = intervalBoundsAndColors;
    pointer = {
      show: showPointer,
      showAbove: false,
      itemStyle: INTERVAL_GAUGE_SERIES_OPTION.pointer?.itemStyle,
    };
  } else {
    pointer = {
      show: showPointer,
      showAbove: false,
    };
  }

  const series: GaugeSeriesOption[] = [
    {
      type: 'gauge',
      startAngle,
      endAngle,
      min,
      max,
      progress,
      animation,
      axisLine: axisLine as GaugeSeriesOption['axisLine'],
      splitLine,
      splitNumber,
      axisLabel,
      axisTick,
      pointer,
      detail,
      // @ts-ignore
      tooltip,
      radius:
        Math.min(width, height) / 2 - axisLabelDistance - axisTickDistance,
      center: ['50%', '55%'],
      data: transformedData,
    },
  ];

  let graphicLegend: EChartsCoreOption['graphic'];
  if (showIntervalLegend && intervalBoundsAndColors.length > 0) {
    let breakpoints: number[];
    try {
      breakpoints = parseNumbersList(intervals, ',').sort((a, b) => a - b);
    } catch {
      breakpoints = [];
    }
    const userLabels = intervalLabels
      ? intervalLabels.split(',').map(s => s.trim())
      : [];
    const legendScale = 0.96; // 0.8 * 1.2 (20% larger)
    const legendFontSize = Math.max(
      9,
      Math.round((fontSize - 2) * legendScale),
    );
    const colorBoxWidth = Math.round(16 * legendScale);
    const colorBoxHeight = Math.round(12 * legendScale);
    const colorBoxRadius = Math.round(3 * legendScale);
    const padding = Math.round(14 * legendScale);
    const gapBetweenItems = Math.round(20 * legendScale);
    const gapBoxToLabel = Math.round(8 * legendScale);
    const approxCharWidth = Math.round(7 * legendScale);
    const rowHeight = colorBoxHeight;
    const labels = intervalBoundsAndColors.map((segment, i) => {
      const leftBound = i === 0 ? min : breakpoints[i - 1];
      const rightBound = i < breakpoints.length ? breakpoints[i] : max;
      const rangeLabel = `${numberFormatter(leftBound)} to ${numberFormatter(
        rightBound,
      )}`;
      return userLabels[i]?.trim() || rangeLabel;
    });
    let x = padding;
    const children: Array<
      | {
          type: 'rect';
          shape: {
            x: number;
            y: number;
            width: number;
            height: number;
            r?: number;
          };
          style: { fill: string; stroke?: string; lineWidth?: number };
          z?: number;
        }
      | {
          type: 'text';
          left: number;
          top: number;
          style: { text: string; fontSize: number; fill?: string };
          z?: number;
        }
    > = [];
    const textBaselineOffset = (colorBoxHeight - legendFontSize) / 2;
    labels.forEach((label, i) => {
      const labelWidth = Math.max(
        label.length * approxCharWidth,
        Math.round(40 * legendScale),
      );
      const itemWidth = colorBoxWidth + gapBoxToLabel + labelWidth;
      children.push({
        type: 'rect',
        shape: {
          x,
          y: padding,
          width: colorBoxWidth,
          height: colorBoxHeight,
          r: colorBoxRadius,
        },
        style: {
          fill: intervalBoundsAndColors[i][1],
          stroke: theme.colors.grayscale.light2,
          lineWidth: 1,
        },
        z: 11,
      });
      children.push({
        type: 'text',
        left: x + colorBoxWidth + gapBoxToLabel,
        top: padding + textBaselineOffset,
        style: {
          text: label,
          fontSize: legendFontSize,
          fill: theme.colors.grayscale.dark2,
        },
        z: 11,
      });
      x += itemWidth + gapBetweenItems;
    });
    const totalWidth = x - gapBetweenItems + padding;
    const totalHeight = rowHeight + padding * 2;
    const bgRect = {
      type: 'rect' as const,
      shape: {
        x: 0,
        y: 0,
        width: totalWidth,
        height: totalHeight,
        r: Math.round(4 * legendScale),
      },
      style: {
        fill: theme.colors.grayscale.light5,
      },
      z: 10,
    };
    graphicLegend = {
      type: 'group',
      right: 16,
      top: 16,
      z: 10,
      children: [bgRect, ...children],
    };
  }

  const echartOptions: EChartsCoreOption = {
    tooltip: {
      ...getDefaultTooltip(refs),
      trigger: 'item',
    },
    series,
  };
  if (graphicLegend) {
    echartOptions.graphic = graphicLegend;
  }

  return {
    formData,
    width,
    height,
    echartOptions,
    setDataMask,
    emitCrossFilters,
    labelMap: Object.fromEntries(columnsLabelMap),
    groupby,
    selectedValues: filterState.selectedValues || [],
    onContextMenu,
    refs,
    coltypeMapping,
  };
}
