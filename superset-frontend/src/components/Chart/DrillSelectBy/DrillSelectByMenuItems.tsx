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

import { useCallback, useState } from 'react';
import ReactDOM from 'react-dom';
import {
  BinaryQueryObjectFilterClause,
  QueryFormData,
  t,
} from '@superset-ui/core';
import { Menu } from 'src/components/Menu';
import {
  inferGroupbyFieldName,
  getFilterColumnName,
} from '../DrillDetail/utils';
import DrillSelectByModal from './DrillSelectByModal';

const DRILL_SELECT_BY = t('Drill Select By');

export interface DrillSelectByMenuItemsProps {
  chartId: number;
  formData: QueryFormData;
  filters?: BinaryQueryObjectFilterClause[];
  onSelection?: () => void;
  onCloseMenu?: () => void;
  showModal: boolean;
  setShowModal: (show: boolean) => void;
  canDownload: boolean;
}

export default function DrillSelectByMenuItems({
  chartId,
  formData,
  filters = [],
  onSelection = () => null,
  onCloseMenu,
  showModal,
  setShowModal,
  canDownload,
}: DrillSelectByMenuItemsProps) {
  const [modalFilters, setModalFilters] = useState<
    BinaryQueryObjectFilterClause[]
  >([]);

  const openModal = useCallback(() => {
    setModalFilters(filters);
    setShowModal(true);
    onCloseMenu?.();
    onSelection();
  }, [filters, onCloseMenu, onSelection, setShowModal]);

  const closeModal = useCallback(() => {
    setShowModal(false);
  }, [setShowModal]);

  // Only disable when there are no filters; modal can infer groupbyFieldName if needed
  const disabled = filters.length === 0;

  const groupbyFieldName = filters?.length
    ? inferGroupbyFieldName(formData, getFilterColumnName(filters[0]))
    : undefined;

  return (
    <>
      <Menu.Item
        key="drill-select-by"
        onClick={disabled ? undefined : openModal}
        disabled={disabled}
      >
        {DRILL_SELECT_BY}
      </Menu.Item>
      {ReactDOM.createPortal(
        <DrillSelectByModal
          chartId={chartId}
          formData={formData}
          initialFilters={modalFilters}
          groupbyFieldName={groupbyFieldName}
          showModal={showModal}
          onHideModal={closeModal}
          canDownload={canDownload}
        />,
        document.body,
      )}
    </>
  );
}
