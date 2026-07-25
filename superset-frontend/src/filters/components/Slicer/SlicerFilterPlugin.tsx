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
 * software distributed under this License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
/* eslint-disable no-param-reassign */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DataMask,
  ensureIsArray,
  ExtraFormData,
  GenericDataType,
  getColumnLabel,
  JsonObject,
  finestTemporalGrainFormatter,
  t,
  tn,
} from '@superset-ui/core';
import { useImmerReducer } from 'use-immer';
import { Select } from 'src/components';
import { SelectValue as AntdSelectValue } from 'antd/lib/select';
import { PluginFilterSlicerProps, SlicerValue } from './types';
import { FilterPluginStyle, StatusMessage, StyledFormItem } from '../common';
import { getDataRecordFormatter, getSlicerExtraFormData } from '../../utils';

type DataMaskAction =
  | { type: 'ownState'; ownState: JsonObject }
  | {
      type: 'filterState';
      extraFormData: ExtraFormData;
      filterState: { value: SlicerValue; label?: string };
    };

function reducer(draft: DataMask, action: DataMaskAction) {
  switch (action.type) {
    case 'ownState':
      draft.ownState = {
        ...draft.ownState,
        ...action.ownState,
      };
      return draft;
    case 'filterState':
      if (
        JSON.stringify(draft.extraFormData) !==
        JSON.stringify(action.extraFormData)
      ) {
        draft.extraFormData = action.extraFormData;
      }
      if (
        JSON.stringify(draft.filterState) !== JSON.stringify(action.filterState)
      ) {
        draft.filterState = { ...draft.filterState, ...action.filterState };
      }

      return draft;
    default:
      return draft;
  }
}

export default function SlicerFilterPlugin(props: PluginFilterSlicerProps) {
  const {
    coltypeMap,
    data,
    filterState,
    formData,
    height,
    isRefreshing,
    width,
    setDataMask,
    setHoveredFilter,
    unsetHoveredFilter,
    setFocusedFilter,
    unsetFocusedFilter,
    setFilterActive,
    showOverflow,
    parentRef,
    inputRef,
  } = props;
  const { enableEmptyFilter, sortAscending = true } = formData;
  const groupby = useMemo(
    () => ensureIsArray(formData.groupby).map(getColumnLabel),
    [formData.groupby],
  );
  const [col] = groupby;
  const [dataMask, dispatchDataMask] = useImmerReducer(reducer, {
    extraFormData: {},
    filterState,
  });
  const datatype: GenericDataType = coltypeMap[col];
  const labelFormatter = useMemo(
    () =>
      getDataRecordFormatter({
        timeFormatter: finestTemporalGrainFormatter(data.map(el => el[col])),
      }),
    [data, col],
  );

  // Get distinct values from data and sort them
  const distinctValues = useMemo(() => {
    const uniqueValues = new Set(
      data.map(el => el[col]).filter(v => v != null),
    );
    const valuesArray = Array.from(uniqueValues) as (string | number)[];

    // Sort based on data type
    if (datatype === GenericDataType.Numeric) {
      return valuesArray.sort((a, b) => {
        const numA = Number(a);
        const numB = Number(b);
        return sortAscending ? numA - numB : numB - numA;
      });
    }
    if (datatype === GenericDataType.Temporal) {
      return valuesArray.sort((a, b) => {
        const dateA = new Date(a as string).getTime();
        const dateB = new Date(b as string).getTime();
        return sortAscending ? dateA - dateB : dateB - dateA;
      });
    }
    // String or other types
    return valuesArray.sort((a, b) => {
      const strA = String(a);
      const strB = String(b);
      return sortAscending
        ? strA.localeCompare(strB)
        : strB.localeCompare(strA);
    });
  }, [data, col, datatype, sortAscending]);

  // Create options for Select components
  const options = useMemo(
    () =>
      distinctValues.map(value => ({
        label: labelFormatter(value, datatype),
        value,
      })),
    [distinctValues, labelFormatter, datatype],
  );

  const updateDataMask = useCallback(
    (startValue: string | number | null, endValue: string | number | null) => {
      const emptyFilter = enableEmptyFilter && (!startValue || !endValue);

      if (emptyFilter) {
        dispatchDataMask({
          type: 'filterState',
          extraFormData: {
            adhoc_filters: [
              {
                expressionType: 'SQL',
                clause: 'WHERE',
                sqlExpression: '1 = 0',
              },
            ],
          },
          filterState: {
            label: undefined,
            value: null,
          },
        });
        return;
      }

      if (!startValue || !endValue) {
        dispatchDataMask({
          type: 'filterState',
          extraFormData: {},
          filterState: {
            label: undefined,
            value: null,
          },
        });
        return;
      }

      const startIndex = distinctValues.indexOf(startValue);
      const endIndex = distinctValues.indexOf(endValue);

      if (startIndex === -1 || endIndex === -1) {
        dispatchDataMask({
          type: 'filterState',
          extraFormData: {},
          filterState: {
            label: undefined,
            value: null,
          },
        });
        return;
      }

      const minIndex = Math.min(startIndex, endIndex);
      const maxIndex = Math.max(startIndex, endIndex);
      const selectedValues = distinctValues.slice(minIndex, maxIndex + 1);

      const label =
        selectedValues.length > 0
          ? `${labelFormatter(selectedValues[0], datatype)} - ${labelFormatter(
              selectedValues[selectedValues.length - 1],
              datatype,
            )} (${selectedValues.length} ${t('values')})`
          : undefined;

      dispatchDataMask({
        type: 'filterState',
        extraFormData: getSlicerExtraFormData(
          col,
          startValue,
          endValue,
          distinctValues,
        ),
        filterState: {
          label,
          value: [startValue, endValue],
        },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      col,
      datatype,
      dispatchDataMask,
      distinctValues,
      enableEmptyFilter,
      labelFormatter,
    ],
  );

  const [startValue, setStartValue] = useState<string | number | null>(
    filterState.value?.[0] ?? null,
  );
  const [endValue, setEndValue] = useState<string | number | null>(
    filterState.value?.[1] ?? null,
  );
  const isInternalUpdate = useRef(false);

  const handleStartChange = useCallback(
    (value?: AntdSelectValue | number | string) => {
      // AntdSelectValue can be RawValue | RawValue[] | LabeledValue | LabeledValue[]
      // For single select, we expect a single value
      let singleValue: string | number | null = null;

      if (value === null || value === undefined) {
        singleValue = null;
      } else if (Array.isArray(value)) {
        // If array, take first element
        const first = value[0];
        if (typeof first === 'object' && first !== null && 'value' in first) {
          singleValue = first.value as string | number | null;
        } else {
          singleValue = first as string | number | null;
        }
      } else if (
        typeof value === 'object' &&
        value !== null &&
        'value' in value
      ) {
        // LabeledValue object
        singleValue = value.value as string | number | null;
      } else {
        // RawValue (string | number)
        singleValue = value as string | number | null;
      }

      isInternalUpdate.current = true;
      setStartValue(singleValue);
      updateDataMask(singleValue, endValue);
    },
    [endValue, updateDataMask],
  );

  const handleEndChange = useCallback(
    (value?: AntdSelectValue | number | string) => {
      // AntdSelectValue can be RawValue | RawValue[] | LabeledValue | LabeledValue[]
      // For single select, we expect a single value
      let singleValue: string | number | null = null;

      if (value === null || value === undefined) {
        singleValue = null;
      } else if (Array.isArray(value)) {
        // If array, take first element
        const first = value[0];
        if (typeof first === 'object' && first !== null && 'value' in first) {
          singleValue = first.value as string | number | null;
        } else {
          singleValue = first as string | number | null;
        }
      } else if (
        typeof value === 'object' &&
        value !== null &&
        'value' in value
      ) {
        // LabeledValue object
        singleValue = value.value as string | number | null;
      } else {
        // RawValue (string | number)
        singleValue = value as string | number | null;
      }

      isInternalUpdate.current = true;
      setEndValue(singleValue);
      updateDataMask(startValue, singleValue);
    },
    [startValue, updateDataMask],
  );

  useEffect(() => {
    // Skip if this is an internal update to prevent infinite loops
    if (isInternalUpdate.current) {
      isInternalUpdate.current = false;
      return;
    }
    // Handle external filterState changes (e.g., from Clear All)
    // When filterState.value is undefined or null, it means the filter was cleared
    const currentStart = filterState.value?.[0] ?? null;
    const currentEnd = filterState.value?.[1] ?? null;
    // Update local state if values changed
    if (startValue !== currentStart) {
      setStartValue(currentStart);
    }
    if (endValue !== currentEnd) {
      setEndValue(currentEnd);
    }
    // Always sync dataMask with filterState to ensure consistency
    // This handles cases like Clear All where filterState.value becomes undefined
    isInternalUpdate.current = true;
    updateDataMask(currentStart, currentEnd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filterState.value)]);

  useEffect(() => {
    setDataMask(dataMask);
    // Reset internal update flag after dataMask is set
    // Use setTimeout to ensure this happens after any filterState updates
    const timer = setTimeout(() => {
      isInternalUpdate.current = false;
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(dataMask)]);

  const formItemExtra = useMemo(() => {
    if (filterState.validateMessage) {
      return (
        <StatusMessage status={filterState.validateStatus}>
          {filterState.validateMessage}
        </StatusMessage>
      );
    }
    return undefined;
  }, [filterState.validateMessage, filterState.validateStatus]);

  const placeholderText =
    distinctValues.length === 0
      ? t('No data')
      : tn(
          '%s option',
          '%s options',
          distinctValues.length,
          distinctValues.length,
        );

  return (
    <FilterPluginStyle height={height} width={width}>
      <StyledFormItem
        validateStatus={filterState.validateStatus}
        extra={formItemExtra}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div>
            <label
              htmlFor="slicer-start-value"
              style={{
                display: 'block',
                marginBottom: '4px',
                fontSize: '12px',
              }}
            >
              {t('Start Value')}
            </label>
            <div
              onMouseEnter={setHoveredFilter}
              onMouseLeave={unsetHoveredFilter}
            >
              <Select
                ariaLabel="slicer-start-value"
                allowClear
                value={startValue ?? undefined}
                disabled={isRefreshing || distinctValues.length === 0}
                getPopupContainer={
                  showOverflow
                    ? () => (parentRef?.current as HTMLElement) || document.body
                    : (trigger: HTMLElement) =>
                        (trigger?.parentNode as HTMLElement) || document.body
                }
                placeholder={placeholderText}
                onFocus={setFocusedFilter}
                onBlur={unsetFocusedFilter}
                onChange={handleStartChange}
                ref={inputRef}
                loading={isRefreshing}
                options={options}
                onDropdownVisibleChange={setFilterActive}
              />
            </div>
          </div>
          <div>
            <label
              htmlFor="slicer-end-value"
              style={{
                display: 'block',
                marginBottom: '4px',
                fontSize: '12px',
              }}
            >
              {t('End Value')}
            </label>
            <div
              onMouseEnter={setHoveredFilter}
              onMouseLeave={unsetHoveredFilter}
            >
              <Select
                ariaLabel="slicer-end-value"
                allowClear
                value={endValue ?? undefined}
                disabled={isRefreshing || distinctValues.length === 0}
                getPopupContainer={
                  showOverflow
                    ? () => (parentRef?.current as HTMLElement) || document.body
                    : (trigger: HTMLElement) =>
                        (trigger?.parentNode as HTMLElement) || document.body
                }
                placeholder={placeholderText}
                onFocus={setFocusedFilter}
                onBlur={unsetFocusedFilter}
                onChange={handleEndChange}
                loading={isRefreshing}
                options={options}
                onDropdownVisibleChange={setFilterActive}
              />
            </div>
          </div>
        </div>
      </StyledFormItem>
    </FilterPluginStyle>
  );
}
