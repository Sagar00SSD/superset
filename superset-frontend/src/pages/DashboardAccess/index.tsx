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
import { t, SupersetClient, useTheme } from '@superset-ui/core';
import { useEffect, useState, useCallback } from 'react';
import { Select, Radio, Button, Alert, Spin } from 'antd';
import rison from 'rison';
import withToasts, { useToasts } from 'src/components/MessageToasts/withToasts';
import SubMenu, { SubMenuProps } from 'src/features/home/SubMenu';

interface Role {
  id: number;
  name: string;
}

interface Dashboard {
  id: number;
  dashboard_title: string;
}

interface DashboardAccessResult {
  mode: 'all' | 'selected';
  dashboard_ids: number[];
  dashboards?: { id: number; dashboard_title: string }[];
}

function DashboardAccessPage() {
  const theme = useTheme();
  const { addSuccessToast, addDangerToast } = useToasts();

  const [roles, setRoles] = useState<Role[]>([]);
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [roleId, setRoleId] = useState<number | null>(null);
  const [mode, setMode] = useState<'all' | 'selected'>('all');
  const [selectedDashboardIds, setSelectedDashboardIds] = useState<number[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchRoles = useCallback(async () => {
    try {
      const { json } = await SupersetClient.get({
        endpoint: '/api/v1/security/dashboard_access_roles/',
      });
      setRoles(json?.result ?? []);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      const msg =
        status === 403
          ? t('Admin access is required to manage dashboard access by role.')
          : err?.message || t('Failed to load roles');
      setError(msg);
      addDangerToast(msg);
    }
  }, [addDangerToast]);

  const fetchDashboards = useCallback(async () => {
    try {
      const q = rison.encode({
        page_size: 1000,
        order_column: 'dashboard_title',
        order_direction: 'asc',
      });
      const { json } = await SupersetClient.get({
        endpoint: `/api/v1/dashboard/?q=${q}`,
      });
      setDashboards(json?.result || []);
    } catch (err: any) {
      addDangerToast(t('Failed to load dashboards'));
    }
  }, [addDangerToast]);

  const fetchConfig = useCallback(
    async (id: number) => {
      setLoadingConfig(true);
      try {
        const { json } = await SupersetClient.get({
          endpoint: `/api/v1/security/roles/${id}/dashboard_access/`,
        });
        const res: DashboardAccessResult = json?.result || {};
        setMode(res.mode || 'all');
        setSelectedDashboardIds(res.dashboard_ids || []);
      } catch (err: any) {
        addDangerToast(t('Failed to load dashboard access config'));
      } finally {
        setLoadingConfig(false);
      }
    },
    [addDangerToast],
  );

  useEffect(() => {
    setLoading(true);
    setError(null);
    Promise.all([fetchRoles(), fetchDashboards()]).finally(() =>
      setLoading(false),
    );
  }, [fetchRoles, fetchDashboards]);

  useEffect(() => {
    if (roleId) fetchConfig(roleId);
  }, [roleId, fetchConfig]);

  const handleSave = async () => {
    if (!roleId) return;
    setSaving(true);
    try {
      await SupersetClient.put({
        endpoint: `/api/v1/security/roles/${roleId}/dashboard_access/`,
        headers: { 'Content-Type': 'application/json' },
        jsonPayload: {
          mode,
          dashboard_ids: mode === 'selected' ? selectedDashboardIds : [],
        },
      });
      addSuccessToast(t('Saved'));
    } catch (err: any) {
      addDangerToast(err?.message || t('Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  const subMenuButtons: SubMenuProps['buttons'] = [];

  if (loading) {
    return (
      <div style={{ padding: 32, textAlign: 'center' }}>
        <Spin size="large" />
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: 32 }}>
        <Alert type="error" message={error} />
      </div>
    );
  }

  return (
    <div className="container">
      <SubMenu name={t('Dashboard access by role')} buttons={subMenuButtons} />
      <div style={{ padding: 24, maxWidth: 800 }}>
        <Alert
          type="info"
          showIcon
          message={t('Note')}
          description={t(
            'Restrict which dashboards a role can see. Dataset permissions still apply. If no dashboards are selected, users see all dashboards allowed by their dataset access. Use this page to restrict by dashboard name (e.g. "Tally [work in progress]").',
          )}
          style={{ marginBottom: 24 }}
        />
        <div style={{ marginBottom: 16 }}>
          <label
            htmlFor="dashboard-access-role-select"
            style={{ display: 'block', marginBottom: 8 }}
          >
            {t('Role')}
          </label>
          <Select
            id="dashboard-access-role-select"
            placeholder={t('Select a role')}
            style={{ width: 320 }}
            allowClear
            value={roleId ?? undefined}
            onChange={v => setRoleId(v ?? null)}
            options={roles.map(r => ({ label: r.name, value: r.id }))}
          />
        </div>
        {roleId && (
          <>
            <div style={{ marginBottom: 16 }}>
              <div
                id="dashboard-access-mode-label"
                role="group"
                aria-label={t('Dashboard access')}
                style={{ marginBottom: 8 }}
              >
                {t('Dashboard access')}
              </div>
              <Radio.Group
                value={mode}
                onChange={e => setMode(e.target.value)}
                optionType="button"
                aria-labelledby="dashboard-access-mode-label"
              >
                <Radio value="all">{t('All dashboards (default)')}</Radio>
                <Radio value="selected">{t('Selected dashboards only')}</Radio>
              </Radio.Group>
            </div>
            {mode === 'selected' && (
              <div style={{ marginBottom: 16 }}>
                <label
                  htmlFor="dashboard-access-dashboards-select"
                  style={{ display: 'block', marginBottom: 8 }}
                >
                  {t('Dashboards')}
                </label>
                <Select
                  id="dashboard-access-dashboards-select"
                  mode="multiple"
                  placeholder={t(
                    'Select dashboards (search by name, e.g. Tally)',
                  )}
                  style={{ width: '100%', minHeight: 200 }}
                  value={selectedDashboardIds}
                  onChange={value =>
                    setSelectedDashboardIds(
                      (Array.isArray(value) ? value : []).map(Number),
                    )
                  }
                  loading={loadingConfig}
                  showSearch
                  optionFilterProp="label"
                  options={dashboards.map(d => ({
                    label: d.dashboard_title || `Dashboard #${d.id}`,
                    value: d.id,
                  }))}
                  filterOption={(input, opt) =>
                    (opt?.label ?? '')
                      .toString()
                      .toLowerCase()
                      .includes(input.toLowerCase())
                  }
                />
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 12,
                    color: theme.colors.grayscale.base,
                  }}
                >
                  {t('Only selected dashboards will be visible to this role.')}
                </div>
              </div>
            )}
            <div style={{ marginTop: 24 }}>
              <Button
                type="primary"
                onClick={handleSave}
                loading={saving}
                disabled={!roleId}
              >
                {t('Save')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default withToasts(DashboardAccessPage);
