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
import {
  forwardRef,
  Key,
  RefObject,
  useCallback,
  useImperativeHandle,
  useState,
} from 'react';
import ReactDOM from 'react-dom';
import { useSelector } from 'react-redux';
import {
  BinaryQueryObjectFilterClause,
  ContextMenuFilters,
  ensureIsArray,
  FeatureFlag,
  isFeatureEnabled,
  QueryFormData,
  t,
} from '@superset-ui/core';
import { RootState } from 'src/dashboard/types';
import { findPermission } from 'src/utils/findPermission';
import { Menu } from 'src/components/Menu';
import { AntdDropdown as Dropdown } from 'src/components/index';
import { getMenuAdjustedY } from '../utils';
import DrillSelectByModal from '../DrillSelectBy/DrillSelectByModal';
import {
  getFilterColumnName,
  inferGroupbyFieldName,
} from '../DrillDetail/utils';

export enum ContextMenuItem {
  CrossFilter,
  DrillToDetail,
  DrillBy,
  DrillSelectBy,
  All,
}
export interface ChartContextMenuProps {
  id: number;
  formData: QueryFormData;
  onSelection: () => void;
  onClose: () => void;
  additionalConfig?: {
    crossFilter?: Record<string, any>;
    drillToDetail?: Record<string, any>;
    drillBy?: Record<string, any>;
  };
  displayedItems?: ContextMenuItem[] | ContextMenuItem;
}

export interface ChartContextMenuRef {
  open: (
    clientX: number,
    clientY: number,
    filters?: ContextMenuFilters,
  ) => void;
}

const ChartContextMenu = (
  {
    id,
    formData,
    onSelection,
    onClose,
    displayedItems = ContextMenuItem.All,
    additionalConfig,
  }: ChartContextMenuProps,
  ref: RefObject<ChartContextMenuRef>,
) => {
  const canExplore = useSelector((state: RootState) =>
    findPermission('can_explore', 'Superset', state.user?.roles),
  );
  const canDatasourceSamples = useSelector((state: RootState) =>
    findPermission('can_samples', 'Datasource', state.user?.roles),
  );
  const canDownload = useSelector((state: RootState) =>
    findPermission('can_csv', 'Superset', state.user?.roles),
  );
  const canDrill = useSelector((state: RootState) =>
    findPermission('can_drill', 'Dashboard', state.user?.roles),
  );
  const canDrillToDetail = (canExplore || canDrill) && canDatasourceSamples;
  const [, setOpenKeys] = useState<Key[]>([]);

  const isDisplayed = (item: ContextMenuItem) =>
    displayedItems === ContextMenuItem.All ||
    ensureIsArray(displayedItems).includes(item);

  const [{ filters, clientX, clientY }, setState] = useState<{
    clientX: number;
    clientY: number;
    filters?: ContextMenuFilters;
  }>({ clientX: 0, clientY: 0 });

  const [drillSelectByModalOpen, setDrillSelectByModalOpen] = useState(false);
  const [drillSelectByModalFilters, setDrillSelectByModalFilters] = useState<
    BinaryQueryObjectFilterClause[]
  >([]);
  const [dropdownVisible, setDropdownVisible] = useState(false);

  const menuItems = [];

  const showDrillSelectBy =
    isFeatureEnabled(FeatureFlag.DrillToDetail) &&
    canDrillToDetail &&
    isDisplayed(ContextMenuItem.DrillSelectBy) &&
    formData.drill_select_by_enabled !== false;

  const itemsCount = showDrillSelectBy ? 1 : 0;

  if (showDrillSelectBy) {
    const drillToDetailFilters = filters?.drillToDetail ?? [];
    const openDrillSelectByModal = (
      selectedFilters: BinaryQueryObjectFilterClause[],
    ) => {
      setDrillSelectByModalFilters(selectedFilters);
      setDrillSelectByModalOpen(true);
      setDropdownVisible(false);
      onSelection?.();
    };
    if (drillToDetailFilters.length > 1) {
      menuItems.push(
        <Menu.SubMenu
          key="drill-select-by-submenu"
          title={t('Drill Select By')}
          popupOffset={[0, 4]}
        >
          {drillToDetailFilters.map((filter, index) => (
            <Menu.Item
              key={`drill-select-by-filter-${index}`}
              onClick={() => openDrillSelectByModal([filter])}
            >
              {`${getFilterColumnName(filter) ?? t('Column')} = ${
                filter.formattedVal ?? filter.val ?? ''
              }`}
            </Menu.Item>
          ))}
          <Menu.Divider key="drill-select-by-divider" />
          <Menu.Item
            key="drill-select-by-all"
            onClick={() => openDrillSelectByModal(drillToDetailFilters)}
          >
            {t('All filters')}
          </Menu.Item>
        </Menu.SubMenu>,
      );
    } else {
      menuItems.push(
        <Menu.Item
          key="drill-select-by"
          onClick={() => openDrillSelectByModal(drillToDetailFilters)}
        >
          {t('Drill Select By')}
        </Menu.Item>,
      );
    }
  }

  const open = useCallback(
    (clientX: number, clientY: number, filters?: ContextMenuFilters) => {
      const adjustedY = getMenuAdjustedY(clientY, itemsCount);
      setState({
        clientX,
        clientY: adjustedY,
        filters,
      });
      setDropdownVisible(true);
      // With controlled visible, we do not click the trigger—that would
      // toggle the dropdown closed. The span remains for overlay positioning.
    },
    [itemsCount],
  );

  useImperativeHandle(
    ref,
    () => ({
      open,
    }),
    [open],
  );

  const drillSelectByGroupbyFieldName =
    filters?.drillToDetail?.length &&
    inferGroupbyFieldName(
      formData,
      getFilterColumnName(filters.drillToDetail[0]),
    );

  return (
    <>
      {ReactDOM.createPortal(
        <Dropdown
          visible={dropdownVisible && menuItems.length > 0}
          onVisibleChange={value => {
            setDropdownVisible(value);
            if (!value) onClose();
          }}
          overlay={
            <Menu
              className="chart-context-menu"
              data-test="chart-context-menu"
              onOpenChange={openKeys => {
                setOpenKeys(openKeys);
              }}
            >
              {menuItems}
            </Menu>
          }
          trigger={['click']}
        >
          <span
            id={`hidden-span-${id}`}
            css={{
              visibility: 'hidden',
              position: 'fixed',
              top: clientY,
              left: clientX,
              width: 1,
              height: 1,
            }}
          />
        </Dropdown>,
        document.body,
      )}
      {ReactDOM.createPortal(
        <DrillSelectByModal
          chartId={id}
          formData={formData}
          initialFilters={drillSelectByModalFilters}
          groupbyFieldName={
            typeof drillSelectByGroupbyFieldName === 'string'
              ? drillSelectByGroupbyFieldName
              : undefined
          }
          showModal={drillSelectByModalOpen}
          onHideModal={() => setDrillSelectByModalOpen(false)}
          canDownload={canDownload}
        />,
        document.body,
      )}
    </>
  );
};

export default forwardRef(ChartContextMenu);
