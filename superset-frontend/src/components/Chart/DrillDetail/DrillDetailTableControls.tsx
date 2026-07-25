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
import { Tag, Input } from 'antd';
import {
  BinaryQueryObjectFilterClause,
  css,
  isAdhocColumn,
  t,
  useTheme,
} from '@superset-ui/core';
import RowCountLabel from 'src/explore/components/RowCountLabel';
import Icons from 'src/components/Icons';

export default function TableControls({
  filters,
  setFilters,
  totalCount,
  loading,
  onReload,
  onDownload,
  isDownloading,
  searchTerm,
  onSearchChange,
}: {
  filters: BinaryQueryObjectFilterClause[];
  setFilters: (filters: BinaryQueryObjectFilterClause[]) => void;
  totalCount?: number;
  loading: boolean;
  onReload: () => void;
  onDownload?: () => void | Promise<void>;
  isDownloading?: boolean;
  searchTerm?: string;
  onSearchChange?: (value: string) => void;
  searchMode?: boolean;
}) {
  const theme = useTheme();
  const filterMap: Record<string, BinaryQueryObjectFilterClause> = useMemo(
    () =>
      Object.assign(
        {},
        ...filters.map(filter => ({
          [isAdhocColumn(filter.col)
            ? (filter.col.label as string)
            : filter.col]: filter,
        })),
      ),
    [filters],
  );

  const removeFilter = useCallback(
    colName => {
      const updatedFilterMap = { ...filterMap };
      delete updatedFilterMap[colName];
      setFilters([...Object.values(updatedFilterMap)]);
    },
    [filterMap, setFilters],
  );

  const filterTags = useMemo(
    () =>
      Object.entries(filterMap)
        .map(([colName, { val, formattedVal }]) => ({
          colName,
          val: formattedVal ?? val,
        }))
        .sort((a, b) => a.colName.localeCompare(b.colName)),
    [filterMap],
  );

  return (
    <div
      css={css`
        display: flex;
        justify-content: space-between;
        padding: ${theme.gridUnit / 2}px 0;
        margin-bottom: ${theme.gridUnit * 2}px;
      `}
    >
      <div
        css={css`
          display: flex;
          flex-wrap: wrap;
          align-items: stretch;
          gap: ${theme.gridUnit * 2}px;
          margin-bottom: -${theme.gridUnit * 4}px;
        `}
      >
        {onSearchChange && (
          <div
            css={css`
              height: ${theme.gridUnit * 6}px;
              min-height: ${theme.gridUnit * 6}px;
              max-height: ${theme.gridUnit * 6}px;
              margin-bottom: ${theme.gridUnit * 4}px;
              display: flex;
              align-items: center;
              flex-shrink: 0;
              overflow: hidden;
            `}
          >
            <Input
              allowClear
              size="small"
              placeholder={t('Search in all columns')}
              value={searchTerm ?? ''}
              onChange={e => onSearchChange(e.target.value)}
              css={css`
                width: ${theme.gridUnit * 50}px;
                height: ${theme.gridUnit * 6}px !important;
                box-sizing: border-box;
                & .ant-input-affix-wrapper,
                &.ant-input-affix-wrapper {
                  height: ${theme.gridUnit * 6}px !important;
                  min-height: unset !important;
                  padding: 0 ${theme.gridUnit * 2}px !important;
                  display: flex !important;
                  align-items: center !important;
                  box-sizing: border-box !important;
                  border-radius: ${theme.borderRadius}px;
                }
                & .ant-input-affix-wrapper::before {
                  display: none !important;
                }
                & .ant-input {
                  height: ${theme.gridUnit * 4}px !important;
                  min-height: unset !important;
                  padding: 0 !important;
                  line-height: ${theme.gridUnit * 4}px !important;
                  font-size: inherit;
                }
              `}
              data-test="drill-detail-search"
            />
          </div>
        )}
        {filterTags.map(({ colName, val }) => (
          <Tag
            closable
            onClose={removeFilter.bind(null, colName)}
            key={colName}
            css={css`
              height: ${theme.gridUnit * 6}px;
              display: inline-flex;
              align-items: center;
              padding: ${theme.gridUnit / 2}px ${theme.gridUnit * 2}px;
              margin-right: ${theme.gridUnit * 4}px;
              margin-bottom: ${theme.gridUnit * 4}px;
              line-height: 1.2;
              box-sizing: border-box;
            `}
            data-test="filter-col"
          >
            <span
              css={css`
                margin-right: ${theme.gridUnit}px;
              `}
            >
              {colName}
            </span>
            <strong data-test="filter-val">{val}</strong>
          </Tag>
        ))}
      </div>
      <div
        css={css`
          display: flex;
          align-items: center;
          gap: ${theme.gridUnit * 2}px;
          height: min-content;
        `}
      >
        <RowCountLabel loading={loading && !totalCount} rowcount={totalCount} />
        {onDownload && (
          <Icons.DownloadOutlined
            iconColor={
              totalCount && totalCount > 0 && !isDownloading
                ? theme.colors.grayscale.light1
                : theme.colors.grayscale.light2
            }
            iconSize="l"
            aria-label={t('Download as Excel')}
            role="button"
            onClick={() => {
              if (totalCount && totalCount > 0 && !isDownloading) {
                onDownload();
              }
            }}
            css={css`
              cursor: ${totalCount && totalCount > 0 && !isDownloading
                ? 'pointer'
                : 'not-allowed'};
            `}
            data-test="drill-detail-download"
          />
        )}
        <Icons.ReloadOutlined
          iconColor={theme.colors.grayscale.light1}
          iconSize="l"
          aria-label={t('Reload')}
          role="button"
          onClick={onReload}
        />
      </div>
    </div>
  );
}
