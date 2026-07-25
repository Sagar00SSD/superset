/* eslint-disable theme-colors/no-literal-colors */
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
import { t, validateNonEmpty } from '@superset-ui/core';
import { ControlPanelConfig } from '@superset-ui/chart-controls';

const config: ControlPanelConfig = {
  controlPanelSections: [
    {
      label: t('Query'),
      expanded: true,
      controlSetRows: [['metric'], ['adhoc_filters']],
    },
    {
      label: t('Gauge Configuration'),
      expanded: true,
      controlSetRows: [
        [
          {
            name: 'minValue',
            config: {
              type: 'TextControl',
              label: t('Minimum Value'),
              description: t('The minimum value for the gauge scale'),
              isFloat: true,
              default: 0,
              renderTrigger: true,
            },
          },
          {
            name: 'maxValue',
            config: {
              type: 'TextControl',
              label: t('Maximum Value'),
              description: t('The maximum value for the gauge scale'),
              isFloat: true,
              default: 100,
              renderTrigger: true,
            },
          },
        ],
        [
          {
            name: 'showLabels',
            config: {
              type: 'CheckboxControl',
              label: t('Show Labels'),
              description: t('Whether to show labels on the gauge'),
              default: true,
              renderTrigger: true,
            },
          },
          {
            name: 'showTicks',
            config: {
              type: 'CheckboxControl',
              label: t('Show Tick Marks'),
              description: t('Whether to show tick marks on the gauge'),
              default: true,
              renderTrigger: true,
            },
          },
        ],
      ],
    },
    {
      label: t('Styling'),
      expanded: true,
      controlSetRows: [
        [
          {
            name: 'gaugeColor',
            config: {
              type: 'ColorPickerControl',
              label: t('Gauge Color'),
              description: t('Color of the gauge arc'),
              default: 'steelblue',
              renderTrigger: true,
            },
          },
          {
            name: 'needleColor',
            config: {
              type: 'ColorPickerControl',
              label: t('Needle Color'),
              description: t('Color of the gauge needle'),
              default: 'crimson',
              renderTrigger: true,
            },
          },
        ],
        [
          {
            name: 'backgroundColor',
            config: {
              type: 'ColorPickerControl',
              label: t('Background Color'),
              description: t('Background color of the gauge'),
              default: 'gainsboro',
              renderTrigger: true,
            },
          },
        ],
      ],
    },
  ],
  controlOverrides: {
    metric: {
      validators: [validateNonEmpty],
      multi: false,
      description: t('The metric to display on the gauge'),
    },
  },
};

export default config;
