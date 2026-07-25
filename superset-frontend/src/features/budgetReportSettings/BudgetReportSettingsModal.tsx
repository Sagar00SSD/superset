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

import { useState, useEffect } from 'react';
import { styled, SupersetClient, t } from '@superset-ui/core';
import { Form, Select, Switch, Input } from 'antd';
import Modal from 'src/components/Modal';
import { createErrorHandler } from 'src/views/CRUD/utils';
import { Dashboard, BudgetReportSetting } from './types';

const StyledFormItem = styled(Form.Item)`
  margin-bottom: ${({ theme }) => theme.gridUnit * 3}px;
`;

interface BudgetReportSettingsModalProps {
  show: boolean;
  setting: BudgetReportSetting | null;
  dashboards: Dashboard[];
  existingSettings: BudgetReportSetting[];
  onHide: () => void;
  onSave: () => void;
  addSuccessToast: (msg: string) => void;
  addDangerToast: (msg: string) => void;
}

function BudgetReportSettingsModal({
  show,
  setting,
  dashboards,
  existingSettings,
  onHide,
  onSave,
  addSuccessToast,
  addDangerToast,
}: BudgetReportSettingsModalProps) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const isEditMode = setting !== null;

  // Get available dashboards (exclude already configured ones if creating new)
  const availableDashboards = dashboards.filter(dashboard => {
    if (isEditMode && setting) {
      // In edit mode, include the current dashboard
      return (
        dashboard.id === setting.dashboard_id ||
        !existingSettings.some(s => s.dashboard_id === dashboard.id)
      );
    }
    // In create mode, exclude already configured dashboards
    return !existingSettings.some(s => s.dashboard_id === dashboard.id);
  });

  // Initialize form values
  useEffect(() => {
    if (show) {
      if (isEditMode && setting) {
        form.setFieldsValue({
          dashboard_id: setting.dashboard_id,
          filter_name: setting.filter_name,
          enabled: setting.enabled,
        });
      } else {
        form.resetFields();
        form.setFieldsValue({
          enabled: true,
        });
      }
    }
  }, [show, isEditMode, setting, form]);

  // Handle form submission
  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setLoading(true);

      if (isEditMode && setting) {
        // Update existing setting
        await SupersetClient.put({
          endpoint: `/api/v1/budget_report_settings/${setting.id}`,
          jsonPayload: {
            filter_name: values.filter_name,
            enabled: values.enabled,
          },
        });
        addSuccessToast(t('Budget report setting updated successfully'));
      } else {
        // Create new setting
        await SupersetClient.post({
          endpoint: '/api/v1/budget_report_settings/',
          jsonPayload: {
            dashboard_id: values.dashboard_id,
            filter_name: values.filter_name,
            enabled: values.enabled ?? true,
          },
        });
        addSuccessToast(t('Budget report setting created successfully'));
      }

      setLoading(false);
      onSave();
    } catch (error) {
      setLoading(false);
      if (error?.errorFields) {
        // Form validation error
        return;
      }
      createErrorHandler(errMsg =>
        addDangerToast(t('Error saving budget report setting: %s', errMsg)),
      )(error);
    }
  };

  // Handle cancel
  const handleCancel = () => {
    form.resetFields();
    onHide();
  };

  return (
    <Modal
      title={
        isEditMode
          ? t('Edit Budget Report Setting')
          : t('Add Budget Report Setting')
      }
      show={show}
      onHide={handleCancel}
      onHandledPrimaryAction={handleSubmit}
      primaryButtonName={t('Save')}
      primaryButtonLoading={loading}
      width="600px"
    >
      <Form form={form} layout="vertical" requiredMark={false}>
        <StyledFormItem
          name="dashboard_id"
          label={t('Dashboard')}
          rules={[
            {
              required: true,
              message: t('Please select a dashboard'),
            },
          ]}
        >
          <Select
            placeholder={t('Select a dashboard')}
            disabled={isEditMode}
            showSearch
            filterOption={(input, option) =>
              String(option?.label ?? '')
                .toLowerCase()
                .includes(input.toLowerCase())
            }
            options={availableDashboards.map(dashboard => ({
              value: dashboard.id,
              label: dashboard.dashboard_title,
            }))}
          />
        </StyledFormItem>

        <StyledFormItem
          name="filter_name"
          label={t('Filter Name')}
          tooltip={t(
            'The name of the filter on the dashboard that represents budget_name. This filter will be used to extract the budget_name value for report generation.',
          )}
          rules={[
            {
              required: true,
              message: t('Please enter the filter name'),
            },
            {
              max: 250,
              message: t('Filter name must be 250 characters or less'),
            },
          ]}
        >
          <Input
            placeholder={t('Enter filter name (e.g., budget_name_filter)')}
            maxLength={250}
          />
        </StyledFormItem>

        <StyledFormItem
          name="enabled"
          label={t('Enabled')}
          valuePropName="checked"
          initialValue
        >
          <Switch />
        </StyledFormItem>
      </Form>
    </Modal>
  );
}

export default BudgetReportSettingsModal;
