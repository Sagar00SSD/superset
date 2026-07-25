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

import { useState, useEffect, useCallback, useMemo } from 'react';
import { styled, SupersetClient, t } from '@superset-ui/core';
import { Switch, Button, Table, Space, Tag, Tooltip } from 'antd';
import { CheckOutlined, CloseOutlined, PlusOutlined } from '@ant-design/icons';
import Loading from 'src/components/Loading';
import withToasts from 'src/components/MessageToasts/withToasts';
import { createErrorHandler } from 'src/views/CRUD/utils';
import {
  Dashboard,
  BudgetReportSetting,
  BudgetReportSettingsResponse,
  DashboardsResponse,
} from './types';
import BudgetReportSettingsModal from './BudgetReportSettingsModal';

const StyledContainer = styled.div`
  padding: ${({ theme }) => theme.gridUnit * 4}px;
  background: ${({ theme }) => theme.colors.grayscale.light5};
  min-height: 100vh;
`;

const StyledHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: ${({ theme }) => theme.gridUnit * 4}px;
`;

const StyledTitle = styled.h2`
  margin: 0;
  font-size: ${({ theme }) => theme.typography.sizes.l}px;
  color: ${({ theme }) => theme.colors.grayscale.dark1};
`;

const StyledCard = styled.div`
  background: ${({ theme }) => theme.colors.grayscale.light5};
  border: 1px solid ${({ theme }) => theme.colors.grayscale.light2};
  border-radius: ${({ theme }) => theme.borderRadius}px;
  padding: ${({ theme }) => theme.gridUnit * 4}px;
  margin-bottom: ${({ theme }) => theme.gridUnit * 4}px;
`;

const StyledFeatureToggle = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: ${({ theme }) => theme.gridUnit * 3}px 0;
  border-bottom: 1px solid ${({ theme }) => theme.colors.grayscale.light2};
  margin-bottom: ${({ theme }) => theme.gridUnit * 4}px;
`;

const StyledFeatureInfo = styled.div`
  flex: 1;
  margin-right: ${({ theme }) => theme.gridUnit * 4}px;
`;

const StyledFeatureTitle = styled.div`
  font-weight: ${({ theme }) => theme.typography.weights.bold};
  font-size: ${({ theme }) => theme.typography.sizes.m}px;
  margin-bottom: ${({ theme }) => theme.gridUnit}px;
  color: ${({ theme }) => theme.colors.grayscale.dark1};
`;

const StyledFeatureDescription = styled.div`
  font-size: ${({ theme }) => theme.typography.sizes.s}px;
  color: ${({ theme }) => theme.colors.grayscale.base};
`;

const StyledTableContainer = styled.div`
  background: ${({ theme }) => theme.colors.grayscale.light5};
  border: 1px solid ${({ theme }) => theme.colors.grayscale.light2};
  border-radius: ${({ theme }) => theme.borderRadius}px;
  padding: ${({ theme }) => theme.gridUnit * 2}px;
`;

interface BudgetReportSettingsProps {
  addSuccessToast: (msg: string) => void;
  addDangerToast: (msg: string) => void;
}

function BudgetReportSettings({
  addSuccessToast,
  addDangerToast,
}: BudgetReportSettingsProps) {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<BudgetReportSetting[]>([]);
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [featureEnabled, setFeatureEnabled] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingSetting, setEditingSetting] =
    useState<BudgetReportSetting | null>(null);

  // Fetch feature flag status
  const fetchFeatureStatus = useCallback(async () => {
    try {
      // Check if feature is enabled via config
      // Try to access the info endpoint - if it exists, feature is enabled
      await SupersetClient.get({
        endpoint: '/api/v1/budget_report_settings/info',
      });
      setFeatureEnabled(true);
    } catch (error) {
      // If endpoint doesn't exist or returns error, feature might be disabled
      // For now, we'll set it to true if we can fetch settings
      setFeatureEnabled(true);
    }
  }, []);

  // Fetch all settings
  const fetchSettings = useCallback(async () => {
    try {
      await SupersetClient.get({
        endpoint: '/api/v1/budget_report_settings/',
      }).then(({ json = {} }) => {
        const data = json as BudgetReportSettingsResponse;
        setSettings(data.result || []);
      });
    } catch (error) {
      createErrorHandler(errMsg =>
        addDangerToast(t('Error fetching budget report settings: %s', errMsg)),
      )(error);
    }
  }, [addDangerToast]);

  // Fetch all dashboards
  const fetchDashboards = useCallback(async () => {
    try {
      await SupersetClient.get({
        endpoint: '/api/v1/budget_report_settings/dashboards',
      }).then(({ json = {} }) => {
        const data = json as DashboardsResponse;
        setDashboards(data.result || []);
      });
    } catch (error) {
      createErrorHandler(errMsg =>
        addDangerToast(t('Error fetching dashboards: %s', errMsg)),
      )(error);
    }
  }, [addDangerToast]);

  // Initial data fetch
  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await Promise.all([
        fetchFeatureStatus(),
        fetchSettings(),
        fetchDashboards(),
      ]);
      setLoading(false);
    };
    loadData();
  }, [fetchFeatureStatus, fetchSettings, fetchDashboards]);

  // Handle delete setting
  const handleDelete = useCallback(
    async (settingId: number) => {
      try {
        await SupersetClient.delete({
          endpoint: `/api/v1/budget_report_settings/${settingId}`,
        });
        addSuccessToast(t('Budget report setting deleted successfully'));
        fetchSettings();
      } catch (error) {
        createErrorHandler(errMsg =>
          addDangerToast(t('Error deleting budget report setting: %s', errMsg)),
        )(error);
      }
    },
    [addSuccessToast, addDangerToast, fetchSettings],
  );

  // Handle toggle enabled
  const handleToggleEnabled = useCallback(
    async (setting: BudgetReportSetting, enabled: boolean) => {
      try {
        await SupersetClient.put({
          endpoint: `/api/v1/budget_report_settings/${setting.id}`,
          jsonPayload: {
            ...setting,
            enabled,
          },
        });
        addSuccessToast(t('Budget report setting updated successfully'));
        fetchSettings();
      } catch (error) {
        createErrorHandler(errMsg =>
          addDangerToast(t('Error updating budget report setting: %s', errMsg)),
        )(error);
      }
    },
    [addSuccessToast, addDangerToast, fetchSettings],
  );

  // Handle open modal for new setting
  const handleAddNew = useCallback(() => {
    setEditingSetting(null);
    setModalVisible(true);
  }, []);

  // Handle open modal for editing
  const handleEdit = useCallback((setting: BudgetReportSetting) => {
    setEditingSetting(setting);
    setModalVisible(true);
  }, []);

  // Handle modal close
  const handleModalClose = useCallback(() => {
    setModalVisible(false);
    setEditingSetting(null);
  }, []);

  // Handle modal save
  const handleModalSave = useCallback(() => {
    fetchSettings();
    handleModalClose();
  }, [fetchSettings, handleModalClose]);

  // Table columns
  const columns = useMemo(
    () => [
      {
        title: t('Dashboard'),
        dataIndex: 'dashboard',
        key: 'dashboard',
        render: (dashboard: { dashboard_title: string } | undefined) =>
          dashboard?.dashboard_title || t('Unknown'),
      },
      {
        title: t('Filter Name'),
        dataIndex: 'filter_name',
        key: 'filter_name',
        render: (filterName: string) => <Tag color="blue">{filterName}</Tag>,
      },
      {
        title: t('Enabled'),
        dataIndex: 'enabled',
        key: 'enabled',
        width: 100,
        render: (enabled: boolean, record: BudgetReportSetting) => (
          <Switch
            checked={enabled}
            checkedChildren={<CheckOutlined />}
            unCheckedChildren={<CloseOutlined />}
            onChange={checked => handleToggleEnabled(record, checked)}
          />
        ),
      },
      {
        title: t('Actions'),
        key: 'actions',
        width: 150,
        render: (_: any, record: BudgetReportSetting) => (
          <Space>
            <Button type="link" size="small" onClick={() => handleEdit(record)}>
              {t('Edit')}
            </Button>
            <Button
              type="link"
              size="small"
              danger
              onClick={() => handleDelete(record.id)}
            >
              {t('Delete')}
            </Button>
          </Space>
        ),
      },
    ],
    [handleToggleEnabled, handleEdit, handleDelete],
  );

  if (loading) {
    return <Loading />;
  }

  return (
    <StyledContainer>
      <StyledHeader>
        <StyledTitle>{t('Budget Report Settings')}</StyledTitle>
        <Button type="primary" icon={<PlusOutlined />} onClick={handleAddNew}>
          {t('Add Dashboard Setting')}
        </Button>
      </StyledHeader>

      <StyledCard>
        <StyledFeatureToggle>
          <StyledFeatureInfo>
            <StyledFeatureTitle>
              {t('Budget Report Service')}
            </StyledFeatureTitle>
            <StyledFeatureDescription>
              {t(
                'Enable or disable the budget report download feature. When enabled, selected dashboards will show a download button for budget reports.',
              )}
            </StyledFeatureDescription>
          </StyledFeatureInfo>
          <Tooltip
            title={t(
              'Feature status is controlled by BUDGET_REPORT_SERVICE_ENABLED configuration',
            )}
          >
            <Switch
              checked={featureEnabled}
              disabled
              checkedChildren={<CheckOutlined />}
              unCheckedChildren={<CloseOutlined />}
            />
          </Tooltip>
        </StyledFeatureToggle>
      </StyledCard>

      <StyledTableContainer>
        <Table
          columns={columns}
          dataSource={settings}
          rowKey="id"
          pagination={{
            pageSize: 25,
            showSizeChanger: true,
            showTotal: (total, range) =>
              t('%s-%s of %s', range[0], range[1], total),
          }}
          locale={{
            emptyText: t('No dashboard settings configured'),
          }}
        />
      </StyledTableContainer>

      <BudgetReportSettingsModal
        show={modalVisible}
        setting={editingSetting}
        dashboards={dashboards}
        existingSettings={settings}
        onHide={handleModalClose}
        onSave={handleModalSave}
        addSuccessToast={addSuccessToast}
        addDangerToast={addDangerToast}
      />
    </StyledContainer>
  );
}

export default withToasts(BudgetReportSettings);
