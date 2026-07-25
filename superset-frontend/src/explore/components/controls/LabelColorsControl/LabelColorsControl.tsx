import { useState, useCallback, useRef } from 'react';
import { Button, Input, Space } from 'antd';
import {
  SortableContainer,
  SortableElement,
  SortableHandle,
  arrayMove,
} from 'react-sortable-hoc';
import { nanoid } from 'nanoid';
import { styled, t, useTheme } from '@superset-ui/core';
import type { ControlComponentProps } from '@superset-ui/chart-controls';
import ControlHeader from 'src/explore/components/ControlHeader';
import Icons from 'src/components/Icons';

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
    background: ${theme.colors.grayscale.light5};
    position: relative;
  `}
`;

const DragHandle = SortableHandle(() => (
  <Icons.Drag
    css={(theme: any) => ({
      cursor: 'move',
      color: theme.colors.grayscale.light1,
    })}
  />
));

export type LabelColorRule = {
  label: string;
  color: string;
};

type InternalRule = LabelColorRule & { id: string };

export type LabelColorsControlProps = ControlComponentProps<
  LabelColorRule[] | Record<string, string>
>;

const SortableItem = SortableElement(
  ({ rule, updateRule, removeRule, theme }: any) => (
    <Row>
      <Space size="small">
        <DragHandle />
        <Input
          placeholder={t('Label name')}
          defaultValue={rule.label}
          onBlur={e => updateRule(rule.id, { label: e.target.value })}
          style={{ width: 160 }}
        />
        <Input
          type="color"
          css={{ width: 40, padding: 2, cursor: 'pointer' }}
          defaultValue={rule.color}
          onBlur={e => updateRule(rule.id, { color: e.target.value })}
        />
        <Button
          type="text"
          size="small"
          css={{
            zIndex: 10,
            '&:hover': { color: theme.colors.error.base },
          }}
          icon={<Icons.XSmall iconColor={theme.colors.grayscale.light1} />}
          aria-label={t('Remove')}
          onClick={e => {
            e.preventDefault();
            e.stopPropagation();
            removeRule(rule.id);
          }}
        />
      </Space>
    </Row>
  ),
);

const SortableList = SortableContainer(
  ({ rules, updateRule, removeRule, theme }: any) => (
    <div style={{ marginBottom: theme.gridUnit * 2 }}>
      {rules.map((rule: any, index: number) => (
        <SortableItem
          key={rule.id}
          index={index}
          rule={rule}
          updateRule={updateRule}
          removeRule={removeRule}
          theme={theme}
        />
      ))}
    </div>
  ),
);

export default function LabelColorsControl({
  value,
  onChange,
  ...rest
}: LabelColorsControlProps) {
  const theme = useTheme();
  const defaultSwatchColor = theme.colors.primary.base;

  const toInternal = useCallback(
    (v: any): InternalRule[] => {
      let base: LabelColorRule[] = [];
      if (Array.isArray(v)) {
        base = v.map(r => ({
          label: r.label || '',
          color: r.color || defaultSwatchColor,
        }));
      } else {
        base = Object.entries(v ?? {}).map(([label, color]) => ({
          label,
          color: color as string,
        }));
      }
      return base.map(r => ({ ...r, id: nanoid() }));
    },
    [defaultSwatchColor],
  );

  // We use a REF for the authoritative internal rules to avoid re-renders and focus loss
  // We use a STATE only for re-rendering the list order
  const [rules, setRules] = useState<InternalRule[]>(() => toInternal(value));
  const rulesRef = useRef<InternalRule[]>(rules);
  rulesRef.current = rules;

  const commit = (nextRules: InternalRule[]) => {
    setRules(nextRules);
    const simplified = nextRules.map(({ label, color }) => ({ label, color }));
    onChange?.(simplified as any);
  };

  const onSortEnd = ({
    oldIndex,
    newIndex,
  }: {
    oldIndex: number;
    newIndex: number;
  }) => {
    if (oldIndex !== newIndex) {
      commit(arrayMove(rulesRef.current, oldIndex, newIndex));
    }
  };

  const addRule = () => {
    commit([
      ...rulesRef.current,
      { id: nanoid(), label: '', color: defaultSwatchColor },
    ]);
  };

  const removeRule = (id: string) => {
    commit(rulesRef.current.filter(r => r.id !== id));
  };

  const updateRule = (id: string, patch: Partial<LabelColorRule>) => {
    const nextRules = rulesRef.current.map(r =>
      r.id === id ? { ...r, ...patch } : r,
    );
    commit(nextRules);
  };

  return (
    <div key={rest.name}>
      <ControlHeader {...rest} />
      <p
        css={{
          color: theme.colors.grayscale.base,
          fontSize: theme.typography.sizes.s,
          marginBottom: theme.gridUnit * 2,
        }}
      >
        {t(
          'Map specific labels to colors. Reorder them by dragging the handle.',
        )}
      </p>
      <SortableList
        rules={rules}
        onSortEnd={onSortEnd}
        useDragHandle
        updateRule={updateRule}
        removeRule={removeRule}
        theme={theme}
        helperClass="sortable-helper"
        distance={5}
      />
      <Button type="dashed" onClick={addRule} block>
        {t('Add label color')}
      </Button>
    </div>
  );
}
