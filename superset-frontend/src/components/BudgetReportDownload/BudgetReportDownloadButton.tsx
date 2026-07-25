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

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSelector, shallowEqual } from 'react-redux';
import { styled, SupersetClient, t } from '@superset-ui/core';
import { Button, Tooltip } from 'antd';
import { DownloadOutlined, LoadingOutlined } from '@ant-design/icons';
import { RootState } from 'src/dashboard/types';
import { useToasts } from 'src/components/MessageToasts/withToasts';
import { BudgetReportSetting } from 'src/features/budgetReportSettings/types';

const StyledContainer = styled.div`
  margin-left: ${({ theme }) => theme.gridUnit * 2}px;
  display: flex;
  align-items: center;
  gap: ${({ theme }) => theme.gridUnit * 2}px;
`;

interface BudgetReportDownloadButtonProps {
  dashboardId: number;
}

const BudgetReportDownloadButton = ({
  dashboardId,
}: BudgetReportDownloadButtonProps) => {
  const { addSuccessToast, addDangerToast } = useToasts();
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<BudgetReportSetting[]>([]);
  const [loadingSettings, setLoadingSettings] = useState(true);

  // Get native filters from Redux state - use shallowEqual to prevent re-renders
  const nativeFilters = useSelector<RootState, Record<string, any>>(
    state => state.nativeFilters?.filters || {},
    shallowEqual,
  );

  // Get dataMask (filter values) from Redux state - use memoization to prevent infinite loops
  const allDataMask = useSelector<RootState, Record<string, any>>(
    state => state.dataMask || {},
    shallowEqual,
  );

  // Memoize filtered dataMask to prevent creating new object on every render
  const dataMask = useMemo(() => {
    const NATIVE_FILTER_PREFIX = 'NATIVE_FILTER-';
    const filtered: Record<string, any> = {};
    Object.entries(allDataMask).forEach(([key, value]) => {
      if (String(key).startsWith(NATIVE_FILTER_PREFIX)) {
        filtered[key] = value;
      }
    });
    return filtered;
  }, [allDataMask]);

  // Load dashboard setting using public endpoint (available to all users)
  useEffect(() => {
    const loadDashboardSetting = async () => {
      try {
        const response = await SupersetClient.get({
          endpoint: `/api/v1/budget_reports/dashboard/${dashboardId}/setting`,
        });
        const data = response.json as { result: BudgetReportSetting };
        if (data.result?.enabled) {
          // Create a setting object compatible with the existing code
          setSettings([
            {
              id: 0, // Not needed for display
              dashboard_id: dashboardId,
              filter_name: data.result.filter_name,
              enabled: data.result.enabled,
            } as BudgetReportSetting,
          ]);
        }
      } catch (error: any) {
        // 404 means no setting exists for this dashboard - that's OK, just don't show button
        // Other errors are also OK - we'll just not show the button
        if (error?.status !== 404) {
          console.error('Failed to load budget report setting:', error);
        }
      } finally {
        setLoadingSettings(false);
      }
    };

    loadDashboardSetting();
  }, [dashboardId]);

  // Find the setting for this dashboard
  const dashboardSetting = useMemo(
    () =>
      settings.find(
        setting => setting.dashboard_id === dashboardId && setting.enabled,
      ),
    [settings, dashboardId],
  );

  // Helper function to get the selected filter value from dataMask using the configured filter name
  const getSelectedFilterValue = useCallback((): string[] => {
    if (!dashboardSetting?.filter_name) return [];

    // Find the native filter by name from the setting
    const filter = Object.values(nativeFilters).find(
      (f: any) => f.name === dashboardSetting.filter_name,
    );

    if (!filter) return [];

    // Get filter values from dataMask
    const NATIVE_FILTER_PREFIX = 'NATIVE_FILTER-';
    const filterId = (filter as any).id;
    const filterIdWithPrefix = String(filterId).startsWith(NATIVE_FILTER_PREFIX)
      ? filterId
      : `${NATIVE_FILTER_PREFIX}${filterId}`;

    // Try both with and without prefix
    const mask = dataMask[filterId] || dataMask[filterIdWithPrefix];

    // Try both filterState (correct) and currentState (legacy)
    const filterValue = mask?.filterState?.value ?? mask?.currentState?.value;

    if (filterValue === undefined || filterValue === null) {
      return [];
    }

    const values = Array.isArray(filterValue) ? filterValue : [filterValue];
    return values.map(String).filter(Boolean);
  }, [dashboardSetting, nativeFilters, dataMask]);

  const handleDownload = async () => {
    // Check if filter is configured
    if (!dashboardSetting?.filter_name) {
      addDangerToast(t('Filter not configured for this dashboard'));
      return;
    }

    // Check if the configured filter exists on the dashboard
    const filter = Object.values(nativeFilters).find(
      (f: any) => f.name === dashboardSetting.filter_name,
    );

    if (!filter) {
      addDangerToast(
        `${t(
          'Filter not found on this dashboard. Please check the dashboard settings.',
        )} (${dashboardSetting.filter_name})`,
      );
      return;
    }

    // Get the selected filter value from the configured filter
    const selectedValues = getSelectedFilterValue();

    setLoading(true);
    try {
      if (selectedValues.length === 0) {
        // No budget selected — download all budgets as a ZIP
        const response = await SupersetClient.post({
          endpoint: '/api/v1/budget_reports/export/all/',
          body: JSON.stringify({}),
          headers: { 'Content-Type': 'application/json' },
          parseMethod: 'raw',
        });

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'all_budget_reports.zip';
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);

        addSuccessToast(t('All budget reports downloaded successfully'));
      } else if (selectedValues.length === 1) {
        // Single budget selected — download as Excel
        const budgetName = selectedValues[0];

        const response = await SupersetClient.post({
          endpoint: '/api/v1/budget_reports/export/',
          body: JSON.stringify({
            budget_name: budgetName,
          }),
          headers: { 'Content-Type': 'application/json' },
          parseMethod: 'raw',
        });

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${budgetName}_budget_report.xlsx`;
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);

        addSuccessToast(t('Budget report downloaded successfully'));
      } else {
        // Multiple budgets selected — download selected budgets as a ZIP
        const response = await SupersetClient.post({
          endpoint: '/api/v1/budget_reports/export/partial/',
          body: JSON.stringify({
            budget_names: selectedValues,
          }),
          headers: { 'Content-Type': 'application/json' },
          parseMethod: 'raw',
        });

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'budget_reports.zip';
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);

        addSuccessToast(t('Selected budget reports downloaded successfully'));
      }
    } catch (error: any) {
      console.error('Failed to download budget report:', error);
      const errorMessage =
        error?.message || error?.error || t('Failed to download budget report');
      addDangerToast(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  // Don't render if settings are loading, no setting found, or setting is disabled
  if (loadingSettings || !dashboardSetting) {
    return null;
  }

  const selectedValues = getSelectedFilterValue();
  let tooltipTitle: string;
  if (selectedValues.length === 0) {
    tooltipTitle = t('No budget selected — will download all budgets as ZIP');
  } else if (selectedValues.length === 1) {
    tooltipTitle = t('Download Budget Report');
  } else {
    tooltipTitle = t('Multiple budgets selected — will download as ZIP');
  }

  return (
    <StyledContainer>
      <Tooltip title={tooltipTitle}>
        <Button
          type="primary"
          icon={loading ? <LoadingOutlined /> : <DownloadOutlined />}
          onClick={handleDownload}
          disabled={loading}
          loading={loading}
        >
          {t('Download Report')}
        </Button>
      </Tooltip>
    </StyledContainer>
  );
};

export default BudgetReportDownloadButton;
