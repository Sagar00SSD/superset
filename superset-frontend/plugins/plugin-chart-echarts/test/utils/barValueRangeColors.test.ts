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
import {
  pickBarColorForValue,
  applyBarValueRangeColorsToSeries,
  isBarValueRangeColoringEligible,
  coerceNumericForBarValue,
} from '../../src/utils/barValueRangeColors';

describe('barValueRangeColors', () => {
  describe('coerceNumericForBarValue', () => {
    it('parses comma-separated and k-suffixed strings', () => {
      expect(coerceNumericForBarValue('122,000')).toBe(122000);
      expect(coerceNumericForBarValue('114,500.5')).toBe(114500.5);
      expect(coerceNumericForBarValue('122k')).toBe(122000);
    });
  });

  describe('pickBarColorForValue', () => {
    it('returns first matching rule color', () => {
      const rules = [
        { min: 0, max: 10, color: '#aaa' },
        { min: 10, max: 20, color: '#bbb' },
      ];
      expect(pickBarColorForValue(5, rules)).toBe('#aaa');
      expect(pickBarColorForValue(15, rules)).toBe('#bbb');
    });

    it('treats unbounded min/max as open', () => {
      const rules = [{ min: null, max: null, color: '#ccc' }];
      expect(pickBarColorForValue(999, rules)).toBe('#ccc');
    });

    it('returns undefined when no rule matches', () => {
      const rules = [{ min: 0, max: 1, color: '#000' }];
      expect(pickBarColorForValue(2, rules)).toBeUndefined();
    });

    it('ignores more than 10 rules', () => {
      const many = Array.from({ length: 12 }, (_, i) => ({
        min: i,
        max: i + 1,
        color: `#${i}00`,
      }));
      expect(pickBarColorForValue(11.5, many)).toBeUndefined();
    });
  });

  describe('applyBarValueRangeColorsToSeries', () => {
    it('maps vertical bar data with comma-string values', () => {
      const series = applyBarValueRangeColorsToSeries(
        {
          type: 'bar',
          data: [
            ['Country_4', '114,000'],
            ['Country_1', '122,000'],
          ],
        },
        [
          { min: null, max: 120000, color: '#0f0' },
          { min: 120001, max: 122000, color: '#00f' },
          { min: 122001, max: null, color: '#f00' },
        ],
        false,
        { fallbackColor: '#ccc' },
      );
      expect(series.data).toEqual([
        {
          value: ['Country_4', '114,000'],
          itemStyle: { color: '#0f0', opacity: undefined },
        },
        {
          value: ['Country_1', '122,000'],
          itemStyle: { color: '#00f', opacity: undefined },
        },
      ]);
    });

    it('maps vertical bar data points with fallback (disables categorical)', () => {
      const series = applyBarValueRangeColorsToSeries(
        {
          type: 'bar',
          data: [
            ['a', 5],
            ['b', 15],
          ],
        },
        [{ min: 0, max: 10, color: '#f00' }],
        false,
        { fallbackColor: '#ccc' },
      );
      expect(series.data).toEqual([
        { value: ['a', 5], itemStyle: { color: '#f00', opacity: undefined } },
        {
          value: ['b', 15],
          itemStyle: { color: '#ccc', opacity: undefined },
        },
      ]);
      expect(
        (series as { type: 'bar'; itemStyle: { color?: string } }).itemStyle,
      ).toMatchObject({ color: '#ccc' });
    });

    it('maps horizontal bar data points with fallback', () => {
      const series = applyBarValueRangeColorsToSeries(
        {
          type: 'bar',
          data: [
            [20, 'x'],
            [3, 'y'],
          ],
        },
        [{ min: 0, max: 10, color: '#0f0' }],
        true,
        { fallbackColor: '#ccc' },
      );
      expect(series.data).toEqual([
        {
          value: [20, 'x'],
          itemStyle: { color: '#ccc', opacity: undefined },
        },
        { value: [3, 'y'], itemStyle: { color: '#0f0', opacity: undefined } },
      ]);
    });
  });

  describe('isBarValueRangeColoringEligible', () => {
    it('rejects stacked or multi-metric configs', () => {
      expect(isBarValueRangeColoringEligible(true, [{}])).toBe(false);
      expect(isBarValueRangeColoringEligible(false, [{}, {}])).toBe(false);
    });

    it('accepts single metric when not stacked (groupby on x-axis is OK)', () => {
      expect(isBarValueRangeColoringEligible(false, [{}])).toBe(true);
    });
  });
});
