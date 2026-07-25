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

import { ReactNode } from 'react';
import { PopoverProps } from 'antd/lib/popover';
import { Comparator, ControlComponentProps } from '@superset-ui/chart-controls';

/** Sentinel value for RAG (Red-Amber-Green) solid band scheme */
export const RAG_COLOR_SCHEME = 'rag';

export type RagDirection = 'ascending' | 'descending';

export type ConditionalFormattingConfig = {
  operator?: Comparator;
  targetValue?: number;
  targetValueLeft?: number;
  targetValueRight?: number;
  column?: string;
  colorScheme?: string;
  /** Only when colorScheme is RAG: low→red high→green (ascending) or reverse (descending) */
  ragDirection?: RagDirection;
  /** Only when colorScheme is RAG: whether custom thresholds are used instead of dataset min/max */
  ragThresholdEnabled?: boolean;
  /** Upper boundary of red zone (values <= ragThresholdT1 are red) */
  ragThresholdT1?: number;
  /** Lower boundary of green zone (values >= ragThresholdT2 are green) */
  ragThresholdT2?: number;
};

export type ConditionalFormattingControlProps = ControlComponentProps<
  ConditionalFormattingConfig[]
> & {
  columnOptions: { label: string; value: string }[];
  removeIrrelevantConditions: boolean;
  verboseMap: Record<string, string>;
  label: string;
  description: string;
  extraColorChoices?: { label: string; value: string }[];
};

export type FormattingPopoverProps = PopoverProps & {
  columns: { label: string; value: string }[];
  onChange: (value: ConditionalFormattingConfig) => void;
  config?: ConditionalFormattingConfig;
  title: string;
  children: ReactNode;
  extraColorChoices?: { label: string; value: string }[];
};
