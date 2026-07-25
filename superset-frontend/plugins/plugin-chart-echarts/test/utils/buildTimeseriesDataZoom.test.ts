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
import type { SeriesOption } from 'echarts';
import {
  buildTimeseriesDataZoom,
  getObservationSeriesMaxDataLength,
} from '../../src/utils/buildTimeseriesDataZoom';

describe('buildTimeseriesDataZoom', () => {
  it('returns empty when not zoomable', () => {
    expect(
      buildTimeseriesDataZoom({
        zoomable: false,
        isHorizontal: false,
        categoryCount: 100,
        visibleCategories: 10,
        startOffset: 0,
      }),
    ).toEqual([]);
  });

  it('uses default 0–100 span when no visible limit', () => {
    const dz = buildTimeseriesDataZoom({
      zoomable: true,
      isHorizontal: false,
      categoryCount: 50,
    });
    expect(dz).toHaveLength(3);
    expect(dz[0]).toMatchObject({
      type: 'slider',
      start: 0,
      end: 100,
      xAxisIndex: 0,
    });
    expect(dz[0]).not.toHaveProperty('minSpan');
  });

  it('computes percent window and offset for visible categories', () => {
    const dz = buildTimeseriesDataZoom({
      zoomable: true,
      isHorizontal: false,
      categoryCount: 100,
      visibleCategories: 10,
      startOffset: 20,
    });
    const slider = dz[0];
    expect(slider).toMatchObject({
      start: 20,
      end: 30,
      minSpan: 10,
      maxSpan: 10,
      xAxisIndex: 0,
    });
  });

  it('uses yAxisIndex for horizontal slider', () => {
    const dz = buildTimeseriesDataZoom({
      zoomable: true,
      isHorizontal: true,
      categoryCount: 20,
      visibleCategories: 5,
      startOffset: 0,
    });
    expect(dz[0]).toMatchObject({
      yAxisIndex: 0,
      minSpan: 25,
      maxSpan: 25,
    });
  });
});

describe('getObservationSeriesMaxDataLength', () => {
  it('returns max data length across series', () => {
    const series = [
      {
        data: [
          [1, 1],
          [2, 2],
        ],
      },
      {
        data: [
          [1, 1],
          [2, 2],
          [3, 3],
        ],
      },
    ] as SeriesOption[];
    expect(getObservationSeriesMaxDataLength(series)).toBe(3);
  });
});
