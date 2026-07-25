/*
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

import { format as d3Format } from 'd3-format';
import NumberFormatter from '../NumberFormatter';
import NumberFormats from '../NumberFormats';

const float2PointFormatter = d3Format(`.2~f`);
const float4PointFormatter = d3Format(`.4~f`);

// Indian numbering system:
// 1,000 = 1K (thousand)
// 1,00,000 = 1L (lakh)
// 1,00,00,000 = 1Cr (crore)
function formatIndianValue(value: number) {
  if (value === 0) {
    return '0';
  }
  const absoluteValue = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  // Crores (1,00,00,000 and above)
  if (absoluteValue >= 10000000) {
    const crores = absoluteValue / 10000000;
    return `${sign}${crores.toFixed(2)}Cr`;
  }

  // Lakhs (1,00,000 to 99,99,999)
  if (absoluteValue >= 100000) {
    const lakhs = absoluteValue / 100000;
    return `${sign}${lakhs.toFixed(2)}L`;
  }

  // Thousands (1,000 to 99,999)
  if (absoluteValue >= 1000) {
    const thousands = absoluteValue / 1000;
    return `${sign}${thousands.toFixed(2)}K`;
  }

  // Values less than 1000
  if (absoluteValue >= 1) {
    return float2PointFormatter(value);
  }

  // Values less than 1
  if (absoluteValue >= 0.001) {
    return float4PointFormatter(value);
  }

  // Very small values - use scientific notation
  return `${sign}${absoluteValue.toExponential(2)}`;
}

export default function createIndianNumberFormatter(
  config: {
    description?: string;
    signed?: boolean;
    id?: string;
    label?: string;
  } = {},
) {
  const { description, signed = false, id, label } = config;
  const getSign = signed ? (value: number) => (value > 0 ? '+' : '') : () => '';

  return new NumberFormatter({
    description,
    formatFunc: value => `${getSign(value)}${formatIndianValue(value)}`,
    id:
      id || signed
        ? NumberFormats.INDIAN_NUMBER_SIGNED
        : NumberFormats.INDIAN_NUMBER,
    label: label ?? 'Indian number formatter',
  });
}
