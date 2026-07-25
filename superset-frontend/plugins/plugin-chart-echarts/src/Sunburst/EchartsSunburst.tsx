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
import { useCallback, useMemo, useState } from 'react';
import {
  BinaryQueryObjectFilterClause,
  getColumnLabel,
  getNumberFormatter,
  getTimeFormatter,
} from '@superset-ui/core';
import { NodeItemOption, SunburstTransformedProps } from './types';
import Echart from '../components/Echart';
import { EventHandlers, TreePathInfo } from '../types';
import { formatSeriesName } from '../utils/series';

export const extractTreePathInfo = (treePathInfo: TreePathInfo[] | undefined) =>
  (treePathInfo ?? [])
    .map(pathInfo => pathInfo?.name || '')
    .filter(path => path !== '');

/** Find node at path (array of names from root to node) in series data. */
function findNodeInSeriesData(
  data: NodeItemOption[],
  path: string[],
): NodeItemOption | null {
  if (path.length === 0) return null;
  const [first, ...rest] = path;
  const node = data.find(item => item.name === first);
  if (!node) return null;
  if (rest.length === 0) return node;
  const children = (node as NodeItemOption).children as
    | NodeItemOption[]
    | undefined;
  return children ? findNodeInSeriesData(children, rest) : null;
}

/**
 * Build a tree that contains only the path from root to the clicked node:
 * each level shows only the node on that path, and the clicked node keeps its children.
 * Each path node gets value = parent value so its segment spans the full ring (100%).
 * Works for any number of levels (not just 3).
 */
function buildPathBranch(
  node: NodeItemOption,
  path: string[],
  depth: number,
): NodeItemOption {
  if (depth === path.length - 1) {
    return { ...node };
  }
  const children = (node as NodeItemOption).children as
    | NodeItemOption[]
    | undefined;
  if (!children?.length) return { ...node, children: [] };
  const nextName = path[depth + 1];
  const nextChild = children.find(c => c.name === nextName);
  if (!nextChild) return { ...node, children: [] };
  const branchChild = buildPathBranch(nextChild, path, depth + 1);
  // So the single path segment spans the full ring, set its value to parent's value
  branchChild.value = node.value;
  // If this path node has multiple children (e.g. outer ring has L 24, L 25, L 26),
  // normalize their values so they sum to parent value and fill the full ring
  const branchChildren = (branchChild as NodeItemOption).children as
    | NodeItemOption[]
    | undefined;
  if (branchChildren?.length) {
    const sum = branchChildren.reduce((s, c) => s + (Number(c.value) || 0), 0);
    if (sum > 0) {
      const parentVal = Number(node.value) || sum;
      const scale = parentVal / sum;
      for (let i = 0; i < branchChildren.length; i += 1) {
        const child = branchChildren[i];
        child.value = (Number(child.value) || 0) * scale;
      }
    }
  }
  return {
    ...node,
    children: [branchChild],
  };
}

/**
 * Get subtree for click-to-focus: only the path from root to clicked node,
 * one node per level; the clicked node keeps its children.
 */
function getSubtreeRoot(
  data: NodeItemOption[],
  path: string[],
): NodeItemOption[] | null {
  if (path.length === 0) return null;
  const rootNode = findNodeInSeriesData(data, [path[0]]);
  if (!rootNode) return null;
  return [buildPathBranch(rootNode, path, 0)];
}

export default function EchartsSunburst(props: SunburstTransformedProps) {
  const {
    height,
    width,
    echartOptions,
    fullSeriesData,
    setDataMask,
    labelMap,
    selectedValues,
    formData,
    onContextMenu,
    refs,
    emitCrossFilters,
    coltypeMapping,
  } = props;
  const { columns } = formData;
  const [focusedPath, setFocusedPath] = useState<string[] | null>(null);

  const getCrossFilterDataMask = useCallback(
    (treePathInfo: TreePathInfo[]) => {
      const treePath = extractTreePathInfo(treePathInfo);
      const name = treePath.join(',');
      const selected = Object.values(selectedValues);
      let values: string[];
      if (selected.includes(name)) {
        values = selected.filter(v => v !== name);
      } else {
        values = [name];
      }
      const labels = values.map(value => labelMap[value]);

      return {
        dataMask: {
          extraFormData: {
            filters:
              values.length === 0 || !columns
                ? []
                : columns.slice(0, treePath.length).map((col, idx) => {
                    const val = labels.map(v => v[idx]);
                    if (val === null || val === undefined)
                      return {
                        col,
                        op: 'IS NULL' as const,
                      };
                    return {
                      col,
                      op: 'IN' as const,
                      val: val as (string | number | boolean)[],
                    };
                  }),
          },
          filterState: {
            value: labels.length ? labels : null,
            selectedValues: values.length ? values : null,
          },
        },
        isCurrentValueSelected: selected.includes(name),
      };
    },
    [columns, labelMap, selectedValues],
  );

  const handleChange = useCallback(
    (treePathInfo: TreePathInfo[]) => {
      if (!emitCrossFilters || !columns?.length) {
        return;
      }

      setDataMask(getCrossFilterDataMask(treePathInfo).dataMask);
    },
    [emitCrossFilters, setDataMask, getCrossFilterDataMask],
  );

  const displayedOptions = useMemo(() => {
    if (!focusedPath?.length || !fullSeriesData?.length) {
      return echartOptions;
    }
    const subtree = getSubtreeRoot(fullSeriesData, focusedPath);
    if (!subtree) return echartOptions;
    const series = echartOptions.series?.[0];
    if (!series || !('data' in series)) return echartOptions;
    return {
      ...echartOptions,
      series: [{ ...series, data: subtree }],
    };
  }, [echartOptions, fullSeriesData, focusedPath]);

  const eventHandlers: EventHandlers = {
    click: props => {
      const { treePathInfo } = props;
      const path = extractTreePathInfo(treePathInfo);
      if (path.length > 0) {
        setFocusedPath(path);
        handleChange(treePathInfo);
      } else {
        setFocusedPath(null);
      }
    },
    contextmenu: async eventParams => {
      if (onContextMenu) {
        eventParams.event.stop();
        const { data, treePathInfo } = eventParams;
        const { records } = data;
        const treePath = extractTreePathInfo(eventParams.treePathInfo);
        const pointerEvent = eventParams.event.event;
        const drillToDetailFilters: BinaryQueryObjectFilterClause[] = [];
        const drillByFilters: BinaryQueryObjectFilterClause[] = [];
        if (columns?.length) {
          treePath.forEach((path, i) =>
            drillToDetailFilters.push({
              col: columns[i],
              op: '==',
              val: records[i],
              formattedVal: path,
            }),
          );
          const val = treePath[treePath.length - 1];
          drillByFilters.push({
            col: columns[treePath.length - 1],
            op: '==',
            val,
            formattedVal: formatSeriesName(val, {
              timeFormatter: getTimeFormatter(formData.dateFormat),
              numberFormatter: getNumberFormatter(formData.numberFormat),
              coltype:
                coltypeMapping?.[getColumnLabel(columns[treePath.length - 1])],
            }),
          });
        }
        onContextMenu(pointerEvent.clientX, pointerEvent.clientY, {
          drillToDetail: drillToDetailFilters,
          crossFilter: columns?.length
            ? getCrossFilterDataMask(treePathInfo)
            : undefined,
          drillBy: { filters: drillByFilters, groupbyFieldName: 'columns' },
        });
      }
    },
  };

  return (
    <Echart
      refs={refs}
      height={height}
      width={width}
      echartOptions={displayedOptions}
      eventHandlers={eventHandlers}
      selectedValues={selectedValues}
    />
  );
}
