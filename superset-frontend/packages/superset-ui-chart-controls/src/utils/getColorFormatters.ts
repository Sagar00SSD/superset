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
import memoizeOne from 'memoize-one';
import { addAlpha, DataRecord } from '@superset-ui/core';
import {
  ColorFormatters,
  Comparator,
  ConditionalFormattingConfig,
  MultipleValueComparators,
  RAG_COLOR_SCHEME,
} from '../types';

/**
 * Coerce a cell value to a finite number for conditional formatting.
 * Query results may use numeric strings (e.g. "1" for 100% fractions); those
 * must be colored the same as number 1.
 */
export const normalizeConditionalFormatNumeric = (
  value: unknown,
): number | undefined => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'boolean') return undefined;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === 'bigint') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }

  const n = Number(value as number);
  return Number.isFinite(n) ? n : undefined;
};

export const round = (num: number, precision = 0) =>
  Number(`${Math.round(Number(`${num}e+${precision}`))}e-${precision}`);

// RAG: one solid fill per band (soft tints, readable with dark table text)
const RAG_RED_SOLID = '#f3cbc8';
const RAG_AMBER_SOLID = '#f8e8b8';
const RAG_GREEN_SOLID = '#c4e6d0';

export const getRagColorFunction = (
  config: ConditionalFormattingConfig,
  columnValues: number[],
) => {
  const ascending = config.ragDirection !== 'descending';

  const useThresholds =
    config.ragThresholdEnabled &&
    config.ragThresholdT1 !== undefined &&
    config.ragThresholdT2 !== undefined;

  if (useThresholds) {
    const t1 = config.ragThresholdT1!;
    const t2 = config.ragThresholdT2!;
    const lo = Math.min(t1, t2);
    const hi = Math.max(t1, t2);

    return (value: number): string | undefined => {
      const n = normalizeConditionalFormatNumeric(value);
      if (n === undefined) return undefined;

      if (lo === hi) {
        if (ascending) {
          return n <= lo ? RAG_RED_SOLID : RAG_GREEN_SOLID;
        }
        return n <= lo ? RAG_GREEN_SOLID : RAG_RED_SOLID;
      }

      if (n <= lo) {
        return ascending ? RAG_RED_SOLID : RAG_GREEN_SOLID;
      }
      if (n >= hi) {
        return ascending ? RAG_GREEN_SOLID : RAG_RED_SOLID;
      }
      return RAG_AMBER_SOLID;
    };
  }

  // Default: split column min–max into three equal value bands (same solid colour per band)
  const min = columnValues.length > 0 ? Math.min(...columnValues) : 0;
  const max = columnValues.length > 0 ? Math.max(...columnValues) : 100;
  const range = max - min || 1;

  return (value: number): string | undefined => {
    const n = normalizeConditionalFormatNumeric(value);
    if (n === undefined) return undefined;
    let t = (n - min) / range;
    t = Math.max(0, Math.min(1, t));
    if (!ascending) {
      t = 1 - t;
    }
    if (t <= 1 / 3) {
      return RAG_RED_SOLID;
    }
    if (t <= 2 / 3) {
      return RAG_AMBER_SOLID;
    }
    return RAG_GREEN_SOLID;
  };
};

const MIN_OPACITY_BOUNDED = 0.05;
const MIN_OPACITY_UNBOUNDED = 0;
const MAX_OPACITY = 1;
export const getOpacity = (
  value: number,
  cutoffPoint: number,
  extremeValue: number,
  minOpacity = MIN_OPACITY_BOUNDED,
  maxOpacity = MAX_OPACITY,
) => {
  if (extremeValue === cutoffPoint) {
    return maxOpacity;
  }
  return Math.min(
    maxOpacity,
    round(
      Math.abs(
        ((maxOpacity - minOpacity) / (extremeValue - cutoffPoint)) *
          (value - cutoffPoint),
      ) + minOpacity,
      2,
    ),
  );
};

export const getColorFunction = (
  {
    operator,
    targetValue,
    targetValueLeft,
    targetValueRight,
    colorScheme,
  }: ConditionalFormattingConfig,
  columnValues: number[],
  alpha?: boolean,
) => {
  let minOpacity = MIN_OPACITY_BOUNDED;
  const maxOpacity = MAX_OPACITY;

  let comparatorFunction: (
    value: number,
    allValues: number[],
  ) => false | { cutoffValue: number; extremeValue: number };
  if (operator === undefined || colorScheme === undefined) {
    return () => undefined;
  }
  if (
    MultipleValueComparators.includes(operator) &&
    (targetValueLeft === undefined || targetValueRight === undefined)
  ) {
    return () => undefined;
  }
  if (
    operator !== Comparator.None &&
    !MultipleValueComparators.includes(operator) &&
    targetValue === undefined
  ) {
    return () => undefined;
  }
  switch (operator) {
    case Comparator.None:
      minOpacity = MIN_OPACITY_UNBOUNDED;
      comparatorFunction = (value: number, allValues: number[]) => {
        const cutoffValue = Math.min(...allValues);
        const extremeValue = Math.max(...allValues);
        return value >= cutoffValue && value <= extremeValue
          ? { cutoffValue, extremeValue }
          : false;
      };
      break;
    case Comparator.GreaterThan:
      comparatorFunction = (value: number, allValues: number[]) =>
        value > targetValue!
          ? { cutoffValue: targetValue!, extremeValue: Math.max(...allValues) }
          : false;
      break;
    case Comparator.LessThan:
      comparatorFunction = (value: number, allValues: number[]) =>
        value < targetValue!
          ? { cutoffValue: targetValue!, extremeValue: Math.min(...allValues) }
          : false;
      break;
    case Comparator.GreaterOrEqual:
      comparatorFunction = (value: number, allValues: number[]) =>
        value >= targetValue!
          ? { cutoffValue: targetValue!, extremeValue: Math.max(...allValues) }
          : false;
      break;
    case Comparator.LessOrEqual:
      comparatorFunction = (value: number, allValues: number[]) =>
        value <= targetValue!
          ? { cutoffValue: targetValue!, extremeValue: Math.min(...allValues) }
          : false;
      break;
    case Comparator.Equal:
      comparatorFunction = (value: number) =>
        value === targetValue!
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.NotEqual:
      comparatorFunction = (value: number, allValues: number[]) => {
        if (value === targetValue!) {
          return false;
        }
        const max = Math.max(...allValues);
        const min = Math.min(...allValues);
        return {
          cutoffValue: targetValue!,
          extremeValue:
            Math.abs(targetValue! - min) > Math.abs(max - targetValue!)
              ? min
              : max,
        };
      };
      break;
    case Comparator.Between:
      comparatorFunction = (value: number) =>
        value > targetValueLeft! && value < targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BetweenOrEqual:
      comparatorFunction = (value: number) =>
        value >= targetValueLeft! && value <= targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BetweenOrLeftEqual:
      comparatorFunction = (value: number) =>
        value >= targetValueLeft! && value < targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BetweenOrRightEqual:
      comparatorFunction = (value: number) =>
        value > targetValueLeft! && value <= targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    default:
      comparatorFunction = () => false;
      break;
  }

  return (value: number) => {
    const n = normalizeConditionalFormatNumeric(value);
    if (n === undefined) return undefined;
    const compareResult = comparatorFunction(n, columnValues);
    if (compareResult === false) return undefined;
    const { cutoffValue, extremeValue } = compareResult;
    if (alpha === undefined || alpha) {
      return addAlpha(
        colorScheme,
        getOpacity(n, cutoffValue, extremeValue, minOpacity, maxOpacity),
      );
    }
    return colorScheme;
  };
};

export const getColorFormatters = memoizeOne(
  (
    columnConfig: ConditionalFormattingConfig[] | undefined,
    data: DataRecord[],
    alpha?: boolean,
  ) =>
    columnConfig?.reduce(
      (acc: ColorFormatters, config: ConditionalFormattingConfig) => {
        if (config?.column === undefined) return acc;

        if (config.colorScheme === RAG_COLOR_SCHEME) {
          const columnValues = data
            .map(row => normalizeConditionalFormatNumeric(row[config.column!]))
            .filter((v): v is number => v !== undefined);
          acc.push({
            column: config.column,
            getColorFromValue: getRagColorFunction(config, columnValues),
          });
          return acc;
        }

        if (
          config?.operator === Comparator.None ||
          (config?.operator !== undefined &&
            (MultipleValueComparators.includes(config?.operator)
              ? config?.targetValueLeft !== undefined &&
                config?.targetValueRight !== undefined
              : config?.targetValue !== undefined))
        ) {
          acc.push({
            column: config?.column,
            getColorFromValue: getColorFunction(
              config,
              data
                .map(row =>
                  normalizeConditionalFormatNumeric(row[config.column!]),
                )
                .filter((v): v is number => v !== undefined),
              alpha,
            ),
          });
        }
        return acc;
      },
      [],
    ) ?? [],
);
