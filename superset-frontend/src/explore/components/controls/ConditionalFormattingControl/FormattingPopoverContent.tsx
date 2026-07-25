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
import { ChangeEvent, useState } from 'react';
import { styled, SupersetTheme, t, useTheme } from '@superset-ui/core';
import { ColorSchemeEnum } from '@superset-ui/plugin-chart-table';
import {
  Comparator,
  MultipleValueComparators,
} from '@superset-ui/chart-controls';
import { Form, FormItem, FormProps } from 'src/components/Form';
import Select from 'src/components/Select/Select';
import { Col, Row } from 'src/components';
import { InputNumber } from 'src/components/Input';
import Button from 'src/components/Button';
import { ConditionalFormattingConfig, RAG_COLOR_SCHEME } from './types';

const FullWidthInputNumber = styled(InputNumber)`
  width: 100%;
`;

const JustifyEnd = styled.div`
  display: flex;
  justify-content: flex-end;
`;

const RAG_DIRECTION_OPTIONS = [
  {
    value: 'ascending' as const,
    label: t('Ascending (low = red, high = green)'),
  },
  {
    value: 'descending' as const,
    label: t('Descending (low = green, high = red)'),
  },
];

const colorSchemeOptions = (theme: SupersetTheme) => [
  { value: theme.colors.success.light1, label: t('success') },
  { value: theme.colors.alert.light1, label: t('alert') },
  { value: theme.colors.error.light1, label: t('error') },
  { value: theme.colors.success.dark1, label: t('success dark') },
  { value: theme.colors.alert.dark1, label: t('alert dark') },
  { value: theme.colors.error.dark1, label: t('error dark') },
  {
    value: RAG_COLOR_SCHEME,
    label: t('RAG — solid red, amber, green (by value band)'),
  },
];

const operatorOptions = [
  { value: Comparator.None, label: t('None') },
  { value: Comparator.GreaterThan, label: '>' },
  { value: Comparator.LessThan, label: '<' },
  { value: Comparator.GreaterOrEqual, label: '≥' },
  { value: Comparator.LessOrEqual, label: '≤' },
  { value: Comparator.Equal, label: '=' },
  { value: Comparator.NotEqual, label: '≠' },
  { value: Comparator.Between, label: '< x <' },
  { value: Comparator.BetweenOrEqual, label: '≤ x ≤' },
  { value: Comparator.BetweenOrLeftEqual, label: '≤ x <' },
  { value: Comparator.BetweenOrRightEqual, label: '< x ≤' },
];

const targetValueValidator =
  (
    compare: (targetValue: number, compareValue: number) => boolean,
    rejectMessage: string,
  ) =>
  (targetValue: number | string) =>
  (_: any, compareValue: number | string) => {
    if (
      !targetValue ||
      !compareValue ||
      compare(Number(targetValue), Number(compareValue))
    ) {
      return Promise.resolve();
    }
    return Promise.reject(new Error(rejectMessage));
  };

const targetValueLeftValidator = targetValueValidator(
  (target: number, val: number) => target > val,
  t('This value should be smaller than the right target value'),
);

const targetValueRightValidator = targetValueValidator(
  (target: number, val: number) => target < val,
  t('This value should be greater than the left target value'),
);

const isOperatorMultiValue = (operator?: Comparator) =>
  operator && MultipleValueComparators.includes(operator);

const isOperatorNone = (operator?: Comparator) =>
  !operator || operator === Comparator.None;

const rulesRequired = [{ required: true, message: t('Required') }];

type GetFieldValue = Pick<Required<FormProps>['form'], 'getFieldValue'>;
const rulesTargetValueLeft = [
  { required: true, message: t('Required') },
  ({ getFieldValue }: GetFieldValue) => ({
    validator: targetValueLeftValidator(getFieldValue('targetValueRight')),
  }),
];

const rulesTargetValueRight = [
  { required: true, message: t('Required') },
  ({ getFieldValue }: GetFieldValue) => ({
    validator: targetValueRightValidator(getFieldValue('targetValueLeft')),
  }),
];

const targetValueLeftDeps = ['targetValueRight'];
const targetValueRightDeps = ['targetValueLeft'];

const shouldFormItemUpdate = (
  prevValues: ConditionalFormattingConfig,
  currentValues: ConditionalFormattingConfig,
) =>
  isOperatorNone(prevValues.operator) !==
    isOperatorNone(currentValues.operator) ||
  isOperatorMultiValue(prevValues.operator) !==
    isOperatorMultiValue(currentValues.operator);

const renderOperator = ({ showOnlyNone }: { showOnlyNone?: boolean } = {}) => (
  <FormItem
    name="operator"
    label={t('Operator')}
    rules={rulesRequired}
    initialValue={operatorOptions[0].value}
  >
    <Select
      ariaLabel={t('Operator')}
      options={showOnlyNone ? [operatorOptions[0]] : operatorOptions}
    />
  </FormItem>
);

const renderOperatorFields = ({ getFieldValue }: GetFieldValue) =>
  isOperatorNone(getFieldValue('operator')) ? (
    <Row gutter={12}>
      <Col span={6}>{renderOperator()}</Col>
    </Row>
  ) : isOperatorMultiValue(getFieldValue('operator')) ? (
    <Row gutter={12}>
      <Col span={9}>
        <FormItem
          name="targetValueLeft"
          label={t('Left value')}
          rules={rulesTargetValueLeft}
          dependencies={targetValueLeftDeps}
          validateTrigger="onBlur"
          trigger="onBlur"
        >
          <FullWidthInputNumber />
        </FormItem>
      </Col>
      <Col span={6}>{renderOperator()}</Col>
      <Col span={9}>
        <FormItem
          name="targetValueRight"
          label={t('Right value')}
          rules={rulesTargetValueRight}
          dependencies={targetValueRightDeps}
          validateTrigger="onBlur"
          trigger="onBlur"
        >
          <FullWidthInputNumber />
        </FormItem>
      </Col>
    </Row>
  ) : (
    <Row gutter={12}>
      <Col span={6}>{renderOperator()}</Col>
      <Col span={18}>
        <FormItem
          name="targetValue"
          label={t('Target value')}
          rules={rulesRequired}
        >
          <FullWidthInputNumber />
        </FormItem>
      </Col>
    </Row>
  );

export const FormattingPopoverContent = ({
  config,
  onChange,
  columns = [],
  extraColorChoices = [],
}: {
  config?: ConditionalFormattingConfig;
  onChange: (config: ConditionalFormattingConfig) => void;
  columns: { label: string; value: string }[];
  extraColorChoices?: { label: string; value: string }[];
}) => {
  const theme = useTheme();
  const colorScheme = colorSchemeOptions(theme);
  const isRagInitial = config?.colorScheme === RAG_COLOR_SCHEME;
  const isGreenOrRed =
    config?.colorScheme === ColorSchemeEnum.Green ||
    config?.colorScheme === ColorSchemeEnum.Red;
  const [showOperatorFields, setShowOperatorFields] = useState(
    config === undefined ? true : !isRagInitial && !isGreenOrRed,
  );
  const [isRagScheme, setIsRagScheme] = useState(isRagInitial);
  const [ragThresholdEnabled, setRagThresholdEnabled] = useState(
    config?.ragThresholdEnabled ?? false,
  );
  const handleColorSchemeChange = (event: any) => {
    const rag = event === RAG_COLOR_SCHEME;
    setIsRagScheme(rag);
    if (!rag) setRagThresholdEnabled(false);
    setShowOperatorFields(
      !(event === ColorSchemeEnum.Green || event === ColorSchemeEnum.Red) &&
        !rag,
    );
  };

  return (
    <Form
      onFinish={onChange}
      initialValues={{
        ...config,
        ragDirection: config?.ragDirection ?? 'ascending',
        ragThresholdEnabled: config?.ragThresholdEnabled ?? false,
        ragThresholdT1: config?.ragThresholdT1,
        ragThresholdT2: config?.ragThresholdT2,
      }}
      requiredMark="optional"
      layout="vertical"
    >
      <Row gutter={12}>
        <Col span={12}>
          <FormItem
            name="column"
            label={t('Column')}
            rules={rulesRequired}
            initialValue={columns[0]?.value}
          >
            <Select ariaLabel={t('Select column')} options={columns} />
          </FormItem>
        </Col>
        <Col span={12}>
          <FormItem
            name="colorScheme"
            label={t('Color scheme')}
            rules={rulesRequired}
            initialValue={colorScheme[0].value}
          >
            <Select
              onChange={handleColorSchemeChange}
              ariaLabel={t('Color scheme')}
              options={[...colorScheme, ...extraColorChoices]}
            />
          </FormItem>
        </Col>
      </Row>
      {isRagScheme && (
        <FormItem
          name="ragDirection"
          label={t('Direction')}
          rules={rulesRequired}
          initialValue="ascending"
        >
          <Select
            ariaLabel={t('RAG direction')}
            options={RAG_DIRECTION_OPTIONS}
          />
        </FormItem>
      )}
      {isRagScheme && (
        <FormItem
          name="ragThresholdEnabled"
          valuePropName="checked"
          getValueFromEvent={(e: ChangeEvent<HTMLInputElement>) =>
            e.target.checked
          }
          style={{ marginBottom: 8 }}
        >
          <label
            htmlFor="rag-threshold-enabled"
            style={{
              cursor: 'pointer',
              display: 'flex',
              gap: 8,
              alignItems: 'center',
            }}
          >
            <input
              id="rag-threshold-enabled"
              type="checkbox"
              checked={ragThresholdEnabled}
              onChange={e => setRagThresholdEnabled(e.target.checked)}
            />
            {t('Use custom thresholds')}
          </label>
        </FormItem>
      )}
      {isRagScheme && ragThresholdEnabled && (
        <Row gutter={12}>
          <Col span={12}>
            <FormItem
              name="ragThresholdT1"
              label={t('Red / Amber boundary')}
              rules={[
                { required: true, message: t('Required') },
                ({ getFieldValue }) => ({
                  validator(_: any, value: number) {
                    const t2 = getFieldValue('ragThresholdT2');
                    if (value === undefined || t2 === undefined || value < t2) {
                      return Promise.resolve();
                    }
                    return Promise.reject(
                      new Error(t('Must be less than Amber / Green boundary')),
                    );
                  },
                }),
              ]}
              dependencies={['ragThresholdT2']}
              validateTrigger="onBlur"
              trigger="onBlur"
            >
              <FullWidthInputNumber />
            </FormItem>
          </Col>
          <Col span={12}>
            <FormItem
              name="ragThresholdT2"
              label={t('Amber / Green boundary')}
              rules={[
                { required: true, message: t('Required') },
                ({ getFieldValue }) => ({
                  validator(_: any, value: number) {
                    const t1 = getFieldValue('ragThresholdT1');
                    if (value === undefined || t1 === undefined || value > t1) {
                      return Promise.resolve();
                    }
                    return Promise.reject(
                      new Error(t('Must be greater than Red / Amber boundary')),
                    );
                  },
                }),
              ]}
              dependencies={['ragThresholdT1']}
              validateTrigger="onBlur"
              trigger="onBlur"
            >
              <FullWidthInputNumber />
            </FormItem>
          </Col>
        </Row>
      )}
      <FormItem noStyle shouldUpdate={shouldFormItemUpdate}>
        {showOperatorFields ? (
          renderOperatorFields
        ) : (
          <Row gutter={12}>
            <Col span={6}>
              {isRagScheme ? null : renderOperator({ showOnlyNone: true })}
            </Col>
          </Row>
        )}
      </FormItem>
      <FormItem>
        <JustifyEnd>
          <Button htmlType="submit" buttonStyle="primary">
            {t('Apply')}
          </Button>
        </JustifyEnd>
      </FormItem>
    </Form>
  );
};
