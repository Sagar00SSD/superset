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
import { useEffect, createRef, useMemo } from 'react';
import { styled } from '@superset-ui/core';
import { scaleLinear } from 'd3-scale';
import { arc } from 'd3-shape';
import { GaugeChartProps, GaugeChartStylesProps } from './types';

// The following Styles component is a <div> element, which has been styled using Emotion
// For docs, visit https://emotion.sh/docs/styled

// Theming variables are provided for your use via a ThemeProvider
// imported from @superset-ui/core. For variables available, please visit
// https://github.com/apache-superset/superset-ui/blob/master/packages/superset-ui-core/src/theme/index.ts

const Styles = styled.div<GaugeChartStylesProps>`
  background-color: ${({ theme }) => theme.colors.grayscale.light5};
  padding: 16px;
  border-radius: 4px;
  height: ${({ height }) => height}px;
  width: ${({ width }) => width}px;
  display: flex;
  align-items: center;
  justify-content: center;

  .gauge-container {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .gauge-value {
    position: absolute;
    text-align: center;
    font-size: 24px;
    font-weight: bold;
    color: ${({ theme }) => theme.colors.grayscale.dark1};
    top: 65%;
  }

  .gauge-label {
    position: absolute;
    text-align: center;
    font-size: 12px;
    color: ${({ theme }) => theme.colors.grayscale.base};
    top: 75%;
  }
`;

/**
 * ******************* WHAT YOU CAN BUILD HERE *******************
 *  In essence, a chart is given a few key ingredients to work with:
 *  * Data: provided via `props.data`
 *  * A DOM element
 *  * FormData (your controls!) provided as props by transformProps.ts
 */

const GaugeChart = (props: GaugeChartProps) => {
  // height and width are the height and width of the DOM element as it exists in the dashboard.
  // There is also a `data` prop, which is, of course, your DATA 🎉
  const { data, height, width, formData } = props;
  const rootElem = createRef<HTMLDivElement>();

  // Extract configuration from formData
  const {
    minValue = 0,
    maxValue = 100,
    showLabels = true,
    showTicks = true,
    gaugeColor = '#1f77b4',
    needleColor = '#d62728',
    backgroundColor = '#f0f0f0',
  } = formData;

  // Calculate the value to display
  const value = useMemo(() => {
    if (!data || data.length === 0) return 0;
    // Assuming the first row contains our metric value
    const firstRow = data[0];
    const keys = Object.keys(firstRow);
    // Get the first numeric value
    for (const key of keys) {
      const val = firstRow[key];
      if (typeof val === 'number') {
        return val;
      }
    }
    return 0;
  }, [data]);

  // Create scales and calculations
  const gaugeRadius = Math.min(width, height) / 2 - 40;
  const innerRadius = gaugeRadius * 0.7;
  const outerRadius = gaugeRadius;

  // Scale for angle calculation (180 degrees for half circle)
  const angleScale = scaleLinear()
    .domain([minValue, maxValue])
    .range([-Math.PI / 2, Math.PI / 2])
    .clamp(true);

  // Create arc generator for the gauge background
  const backgroundArc = arc()
    .innerRadius(innerRadius)
    .outerRadius(outerRadius)
    .startAngle(-Math.PI / 2)
    .endAngle(Math.PI / 2);

  // Create arc generator for the value arc
  const valueArc = arc()
    .innerRadius(innerRadius)
    .outerRadius(outerRadius)
    .startAngle(-Math.PI / 2)
    .endAngle(angleScale(value) || 0);

  // Calculate needle position
  const needleAngle = angleScale(value) || 0;
  const needleLength = innerRadius - 10;
  const needleX = Math.cos(needleAngle) * needleLength;
  const needleY = Math.sin(needleAngle) * needleLength;

  // Generate tick marks
  const ticks = useMemo(() => {
    if (!showTicks) return [];
    const tickCount = 5;
    const tickValues = [];
    for (let i = 0; i <= tickCount; i += 1) {
      tickValues.push(minValue + (i * (maxValue - minValue)) / tickCount);
    }
    return tickValues;
  }, [minValue, maxValue, showTicks]);

  useEffect(() => {
    // Any additional setup can be done here
  }, []);

  const centerX = width / 2;
  const centerY = height / 2 + 20; // Offset slightly down for better centering

  return (
    <Styles ref={rootElem} height={height} width={width}>
      <div className="gauge-container">
        <svg width={width} height={height}>
          {/* Background arc */}
          <path
            d={backgroundArc(null as any) || ''}
            fill={backgroundColor}
            stroke="#ccc"
            strokeWidth="2"
            transform={`translate(${centerX}, ${centerY})`}
          />

          {/* Value arc */}
          <path
            d={(valueArc(null as any) as string) || ''}
            fill={gaugeColor}
            transform={`translate(${centerX}, ${centerY})`}
          />

          {/* Tick marks */}
          {showTicks &&
            ticks.map((tickValue, index) => {
              const tickAngle = angleScale(tickValue) || 0;
              const tickInnerRadius = outerRadius + 5;
              const tickOuterRadius = outerRadius + 15;
              const tickX1 = Math.cos(tickAngle) * tickInnerRadius;
              const tickY1 = Math.sin(tickAngle) * tickInnerRadius;
              const tickX2 = Math.cos(tickAngle) * tickOuterRadius;
              const tickY2 = Math.sin(tickAngle) * tickOuterRadius;

              return (
                <g key={index} transform={`translate(${centerX}, ${centerY})`}>
                  <line
                    x1={tickX1}
                    y1={tickY1}
                    x2={tickX2}
                    y2={tickY2}
                    stroke="#666"
                    strokeWidth="2"
                  />
                  {showLabels && (
                    <text
                      x={Math.cos(tickAngle) * (tickOuterRadius + 20)}
                      y={Math.sin(tickAngle) * (tickOuterRadius + 20)}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="12"
                      fill="#666"
                    >
                      {tickValue.toFixed(0)}
                    </text>
                  )}
                </g>
              );
            })}

          {/* Needle */}
          <g transform={`translate(${centerX}, ${centerY})`}>
            <line
              x1="0"
              y1="0"
              x2={needleX}
              y2={needleY}
              stroke={needleColor}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <circle cx="0" cy="0" r="6" fill={needleColor} />
          </g>
        </svg>

        {/* Value display */}
        <div className="gauge-value">{value.toFixed(1)}</div>

        {showLabels && (
          <div className="gauge-label">
            {formData.metric?.label || 'Value000000Manoj'}
          </div>
        )}
      </div>
    </Styles>
  );
};

export default GaugeChart;
