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
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useEffect, useState } from 'react';
import { Button, Input, InputNumber, Space } from 'antd';
import { styled, t, useTheme } from '@superset-ui/core';
import type { BarValueRangeColorRule } from '@superset-ui/plugin-chart-echarts';
import type { ControlComponentProps } from '@superset-ui/chart-controls';
import ControlHeader from 'src/explore/components/ControlHeader';
import Icons from 'src/components/Icons';

const MAX_RANGES = 10;

const Row = styled.div`
  ${({ theme }) => `
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: ${theme.gridUnit * 2}px;
    margin-bottom: ${theme.gridUnit * 2}px;
    padding: ${theme.gridUnit * 2}px;
    border: 1px solid ${theme.colors.grayscale.light2};
    border-radius: ${theme.gridUnit}px;
  `}
`;

export type BarValueRangeColorsControlProps = ControlComponentProps<
  BarValueRangeColorRule[]
>;

export default function BarValueRangeColorsControl({
  value,
  onChange,
  ...rest
}: BarValueRangeColorsControlProps) {
  const theme = useTheme();
  const defaultSwatchColor = theme.colors.primary.base;
  const [rules, setRules] = useState<BarValueRangeColorRule[]>(
    () => value ?? [],
  );

  useEffect(() => {
    if (value !== undefined) {
      setRules(value ?? []);
    }
  }, [value]);

  const commit = (next: BarValueRangeColorRule[]) => {
    setRules(next);
    onChange?.(next);
  };

  const addRule = () => {
    if (rules.length >= MAX_RANGES) return;
    commit([...rules, { min: null, max: null, color: defaultSwatchColor }]);
  };

  const removeRule = (index: number) => {
    commit(rules.filter((_, i) => i !== index));
  };

  const updateRule = (
    index: number,
    patch: Partial<BarValueRangeColorRule>,
  ) => {
    commit(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  return (
    <div>
      <ControlHeader {...rest} />
      <p
        css={{
          color: theme.colors.grayscale.base,
          fontSize: theme.typography.sizes.s,
          marginBottom: theme.gridUnit * 2,
        }}
      >
        {t(
          'Colors each bar by its numeric value. Rules are checked in order; the first matching range wins. Leave min or max empty for an open bound.',
        )}
      </p>
      {rules.map((rule, index) => (
        <Row key={index}>
          <span css={{ minWidth: 24 }}>{index + 1}.</span>
          <Space size="small">
            <span>{t('Min')}</span>
            <InputNumber
              value={
                rule.min === null || rule.min === undefined
                  ? undefined
                  : rule.min
              }
              placeholder={t('min')}
              onChange={v =>
                updateRule(index, {
                  min: v === null || v === undefined ? null : Number(v),
                })
              }
            />
            <span>{t('Max')}</span>
            <InputNumber
              value={
                rule.max === null || rule.max === undefined
                  ? undefined
                  : rule.max
              }
              placeholder={t('max')}
              onChange={v =>
                updateRule(index, {
                  max: v === null || v === undefined ? null : Number(v),
                })
              }
            />
            <Input
              type="color"
              css={{ width: 40, padding: 2, cursor: 'pointer' }}
              value={
                /^#[0-9A-Fa-f]{6}$/.test(rule.color)
                  ? rule.color
                  : defaultSwatchColor
              }
              onChange={e => updateRule(index, { color: e.target.value })}
            />
            <Button
              type="text"
              icon={<Icons.XSmall iconColor={theme.colors.grayscale.light1} />}
              aria-label={t('Remove')}
              onClick={() => removeRule(index)}
            />
          </Space>
        </Row>
      ))}
      <Button
        type="dashed"
        onClick={addRule}
        disabled={rules.length >= MAX_RANGES}
        block
      >
        {t('Add range')} ({rules.length}/{MAX_RANGES})
      </Button>
    </div>
  );
}
