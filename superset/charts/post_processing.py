# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
"""
Functions to reproduce the post-processing of data on text charts.

Some text-based charts (pivot tables and t-test table) perform
post-processing of the data in JavaScript. When sending the data
to users in reports we want to show the same data they would see
on Explore.

In order to do that, we reproduce the post-processing in Python
for these chart types.
"""

from io import StringIO
from typing import Any, Optional, TYPE_CHECKING, Union
import ast
import json
import logging

import numpy as np
import pandas as pd
from flask import current_app
from flask_babel import gettext as __

from superset.common.chart_data import ChartDataResultFormat
from superset.utils.core import (
    extract_dataframe_dtypes,
    get_column_names,
    get_metric_names,
)
from superset.utils import excel

if TYPE_CHECKING:
    from superset.connectors.sqla.models import BaseDatasource
    from superset.models.sql_lab import Query


def get_column_key(label: tuple[str, ...], metrics: list[str]) -> tuple[Any, ...]:
    """
    Sort columns when combining metrics.

    MultiIndex labels have the metric name as the last element in the
    tuple. We want to sort these according to the list of passed metrics.
    """
    parts: list[Any] = list(label)
    metric = parts[-1]
    parts[-1] = metrics.index(metric)
    return tuple(parts)


def pivot_df(  # pylint: disable=too-many-locals, too-many-arguments, too-many-statements, too-many-branches
    df: pd.DataFrame,
    rows: list[str],
    columns: list[str],
    metrics: list[str],
    aggfunc: str = "Sum",
    transpose_pivot: bool = False,
    combine_metrics: bool = False,
    show_rows_total: bool = False,
    show_columns_total: bool = False,
    apply_metrics_on_rows: bool = False,
) -> pd.DataFrame:
    metric_name = __("Total (%(aggfunc)s)", aggfunc=aggfunc)

    if transpose_pivot:
        rows, columns = columns, rows

    # to apply the metrics on the rows we pivot the dataframe, apply the
    # metrics to the columns, and pivot the dataframe back before
    # returning it
    if apply_metrics_on_rows:
        rows, columns = columns, rows
        axis = {"columns": 0, "rows": 1}
    else:
        axis = {"columns": 1, "rows": 0}

    # pivoting with null values will create an empty df
    df = df.fillna("SUPERSET_PANDAS_NAN")

    # pivot data; we'll compute totals and subtotals later
    if rows or columns:
        df = df.pivot_table(
            index=rows,
            columns=columns,
            values=metrics,
            aggfunc=pivot_v2_aggfunc_map[aggfunc],
            margins=False,
        )
        # CRITICAL: Set index names to match row columns for proper Excel export
        # pandas pivot_table may not preserve index names correctly
        if rows and isinstance(df.index, pd.MultiIndex):
            df.index.names = rows[:df.index.nlevels]
        elif rows and not isinstance(df.index, pd.MultiIndex):
            df.index.name = rows[0] if len(rows) == 1 else None
    else:
        # if there's no rows nor columns we have a single value; update
        # the index with the metric name so it shows up in the table
        df.index = pd.Index([*df.index[:-1], metric_name], name="metric")

    # if no rows were passed the metrics will be in the rows, so we
    # need to move them back to columns
    if columns and not rows:
        df = df.stack()
        if not isinstance(df, pd.DataFrame):
            df = df.to_frame()
        df = df.T
        df = df[metrics]
        df.index = pd.Index([*df.index[:-1], metric_name], name="metric")

    # combining metrics changes the column hierarchy, moving the metric
    # from the top to the bottom, eg:
    #
    # ('SUM(col)', 'age', 'name') => ('age', 'name', 'SUM(col)')
    if combine_metrics and isinstance(df.columns, pd.MultiIndex):
        # move metrics to the lowest level
        new_order = [*range(1, df.columns.nlevels), 0]
        df = df.reorder_levels(new_order, axis=1)

        # sort columns, combining metrics for each group
        decorated_columns = [(col, i) for i, col in enumerate(df.columns)]
        grouped_columns = sorted(
            decorated_columns, key=lambda t: get_column_key(t[0], metrics)
        )
        indexes = [i for col, i in grouped_columns]
        df = df[df.columns[indexes]]
    elif rows:
        # if metrics were not combined we sort the dataframe by the list
        # of metrics defined by the user
        df = df[metrics]

    # compute fractions, if needed
    if aggfunc.endswith(" as Fraction of Total"):
        total = df.sum().sum()
        df = df.astype(total.dtypes) / total
    elif aggfunc.endswith(" as Fraction of Columns"):
        total = df.sum(axis=axis["rows"])
        df = df.astype(total.dtypes).div(total, axis=axis["columns"])
    elif aggfunc.endswith(" as Fraction of Rows"):
        total = df.sum(axis=axis["columns"])
        df = df.astype(total.dtypes).div(total, axis=axis["rows"])

    # convert to a MultiIndex to simplify logic
    if not isinstance(df.index, pd.MultiIndex):
        # Set index names to match the row columns for proper Excel export
        index_names = rows if rows else None
        df.index = pd.MultiIndex.from_tuples(
            [(str(i),) for i in df.index],
            names=index_names
        )
    else:
        # If already MultiIndex, ensure names are set correctly
        if rows and df.index.names != rows[:df.index.nlevels]:
            # Update names to match row columns
            names = list(df.index.names)
            for i, row_name in enumerate(rows[:len(names)]):
                names[i] = row_name
            df.index.names = names
    
    if not isinstance(df.columns, pd.MultiIndex):
        # Set column names to match the column grouping for proper Excel export
        column_names = columns if columns else None
        df.columns = pd.MultiIndex.from_tuples(
            [(str(i),) for i in df.columns],
            names=column_names
        )
    else:
        # If already MultiIndex, ensure names are set correctly
        if columns and df.columns.names != columns[:df.columns.nlevels]:
            # Update names to match column grouping
            names = list(df.columns.names)
            for i, col_name in enumerate(columns[:len(names)]):
                names[i] = col_name
            df.columns.names = names

    if show_rows_total:
        # add subtotal for each group and overall total; we start from the
        # overall group, and iterate deeper into subgroups
        groups = df.columns
        if not apply_metrics_on_rows:
            for col in df.columns:
                # we need to replace the temporary placeholder with either a string
                # or np.nan, depending on the column type so that they can sum correctly
                if pd.api.types.is_numeric_dtype(df[col]):
                    df[col].replace("SUPERSET_PANDAS_NAN", np.nan, inplace=True)
                else:
                    df[col].replace("SUPERSET_PANDAS_NAN", "nan", inplace=True)
        else:
            # when we applied metrics on rows, we switched the columns and rows
            # so checking column type doesn't apply. Replace everything with np.nan
            df.replace("SUPERSET_PANDAS_NAN", np.nan, inplace=True)
        for level in range(df.columns.nlevels):
            subgroups = {group[:level] for group in groups}
            for subgroup in subgroups:
                slice_ = df.columns.get_loc(subgroup)
                subtotal = pivot_v2_aggfunc_map[aggfunc](df.iloc[:, slice_], axis=1)
                depth = df.columns.nlevels - len(subgroup) - 1
                total = metric_name if level == 0 else __("Subtotal")
                subtotal_name = tuple([*subgroup, total, *([""] * depth)])
                # insert column after subgroup
                df.insert(int(slice_.stop), subtotal_name, subtotal)

    if rows and show_columns_total:
        # add subtotal for each group and overall total; we start from the
        # overall group, and iterate deeper into subgroups
        groups = df.index
        # Sort index to avoid performance warnings about lexsort depth
        if isinstance(df.index, pd.MultiIndex):
            df = df.sort_index()
        for level in range(df.index.nlevels):
            subgroups = {group[:level] for group in groups}
            for subgroup in subgroups:
                slice_ = df.index.get_loc(subgroup)
                subtotal = pivot_v2_aggfunc_map[aggfunc](
                    df.iloc[slice_, :].apply(pd.to_numeric, errors="coerce"), axis=0
                )
                depth = df.index.nlevels - len(subgroup) - 1
                total = metric_name if level == 0 else __("Subtotal")
                subtotal.name = tuple([*subgroup, total, *([""] * depth)])
                # insert row after subgroup
                df = pd.concat(
                    [df[: slice_.stop], subtotal.to_frame().T, df[slice_.stop :]]
                )

    # if we want to apply the metrics on the rows we need to pivot the
    # dataframe back
    if apply_metrics_on_rows:
        df = df.T

    # replace the remaining temporary placeholder string for np.nan after pivoting
    df.replace("SUPERSET_PANDAS_NAN", np.nan, inplace=True)
    df.rename(
        index={"SUPERSET_PANDAS_NAN": np.nan},
        columns={"SUPERSET_PANDAS_NAN": np.nan},
        inplace=True,
    )
    
    # CRITICAL: Ensure index names are set correctly for Excel export
    # This must be done at the end, after all operations that might reset names
    if rows and isinstance(df.index, pd.MultiIndex):
        # Ensure all index level names are set from rows parameter
        current_names = list(df.index.names)
        for i in range(min(len(rows), len(current_names), df.index.nlevels)):
            if current_names[i] is None or (isinstance(current_names[i], str) and current_names[i].startswith('level_')):
                current_names[i] = rows[i]
        df.index.names = current_names
    
    # CRITICAL: Ensure column names are set correctly for Excel export
    if columns and isinstance(df.columns, pd.MultiIndex):
        # Ensure all column level names are set from columns parameter
        current_names = list(df.columns.names)
        for i in range(min(len(columns), len(current_names), df.columns.nlevels)):
            if current_names[i] is None or (isinstance(current_names[i], str) and current_names[i].startswith('level_')):
                current_names[i] = columns[i]
        df.columns.names = current_names

    return df


def list_unique_values(series: pd.Series) -> str:
    """
    List unique values in a series.
    """
    return ", ".join({str(v) for v in pd.Series.unique(series)})


pivot_v2_aggfunc_map = {
    "Count": pd.Series.count,
    "Count Unique Values": pd.Series.nunique,
    "List Unique Values": list_unique_values,
    "Sum": pd.Series.sum,
    "Average": pd.Series.mean,
    "Median": pd.Series.median,
    "Sample Variance": lambda series: pd.series.var(series) if len(series) > 1 else 0,
    "Sample Standard Deviation": (
        lambda series: pd.series.std(series) if len(series) > 1 else 0,
    ),
    "Minimum": pd.Series.min,
    "Maximum": pd.Series.max,
    "First": lambda series: series[:1],
    "Last": lambda series: series[-1:],
    "Sum as Fraction of Total": pd.Series.sum,
    "Sum as Fraction of Rows": pd.Series.sum,
    "Sum as Fraction of Columns": pd.Series.sum,
    "Count as Fraction of Total": pd.Series.count,
    "Count as Fraction of Rows": pd.Series.count,
    "Count as Fraction of Columns": pd.Series.count,
}


def pivot_table_v2(
    df: pd.DataFrame,
    form_data: dict[str, Any],
    datasource: Optional[Union["BaseDatasource", "Query"]] = None,
) -> pd.DataFrame:
    """
    Pivot table v2.
    """
    verbose_map = datasource.data["verbose_map"] if datasource else None

    return pivot_df(
        df,
        rows=get_column_names(form_data.get("groupbyRows"), verbose_map),
        columns=get_column_names(form_data.get("groupbyColumns"), verbose_map),
        metrics=get_metric_names(form_data["metrics"], verbose_map),
        aggfunc=form_data.get("aggregateFunction", "Sum"),
        transpose_pivot=bool(form_data.get("transposePivot")),
        combine_metrics=bool(form_data.get("combineMetric")),
        show_rows_total=bool(form_data.get("rowTotals")),
        show_columns_total=bool(form_data.get("colTotals")),
        apply_metrics_on_rows=form_data.get("metricsLayout") == "ROWS",
    )


def custom_pivot_table(
    df: pd.DataFrame,
    form_data: dict[str, Any],
    datasource: Optional[Union["BaseDatasource", "Query"]] = None,
) -> pd.DataFrame:
    """
    Custom pivot table with selective subtotals and cumulative columns support.
    This replicates the custom pivot table's JavaScript logic for Excel export.
    """
    verbose_map = datasource.data["verbose_map"] if datasource else None

    # Get configuration
    rows = get_column_names(form_data.get("groupbyRows"), verbose_map)
    columns = get_column_names(form_data.get("groupbyColumns"), verbose_map)
    metrics = get_metric_names(form_data["metrics"], verbose_map)
    aggfunc = form_data.get("aggregateFunction", "Sum")
    transpose_pivot = bool(form_data.get("transposePivot"))
    combine_metrics = bool(form_data.get("combineMetric"))
    apply_metrics_on_rows = form_data.get("metricsLayout") == "ROWS"
    
    # Subtotal configuration
    row_subtotals = bool(form_data.get("rowSubTotals"))
    col_subtotals = bool(form_data.get("colSubTotals"))
    row_subtotal_levels = form_data.get("rowSubtotalLevels", [])
    # Try both possible key names
    row_subtotal_display_columns_raw = form_data.get("rowSubtotalColumns") or form_data.get("rowSubtotalDisplayColumns", [])
    
    # Ensure it's a list of integers
    if isinstance(row_subtotal_display_columns_raw, str):
        import json
        try:
            row_subtotal_display_columns = json.loads(row_subtotal_display_columns_raw)
        except:
            row_subtotal_display_columns = []
    elif isinstance(row_subtotal_display_columns_raw, list):
        row_subtotal_display_columns = [int(x) if isinstance(x, (int, str)) else x for x in row_subtotal_display_columns_raw]
    else:
        row_subtotal_display_columns = []
    
    # Cumulative columns configuration
    show_cumulative = bool(form_data.get("showCumulativeColumns"))
    cumulative_names_json = form_data.get("cumulativeColumnNames", "{}")
    
    # Parse cumulative column names
    try:
        import json
        cumulative_names = json.loads(cumulative_names_json) if isinstance(cumulative_names_json, str) else cumulative_names_json
    except Exception:
        cumulative_names = {}
    
    # Custom calculated columns configuration
    custom_calculated_columns_json = form_data.get("customCalculatedColumns", "[]")
    try:
        import json
        custom_calculated_columns = json.loads(custom_calculated_columns_json) if isinstance(custom_calculated_columns_json, str) else custom_calculated_columns_json
        if not isinstance(custom_calculated_columns, list):
            custom_calculated_columns = []
    except Exception:
        custom_calculated_columns = []
    
    # First create the basic pivot table
    pivot_result = pivot_df(
        df,
        rows=rows,
        columns=columns,
        metrics=metrics,
        aggfunc=aggfunc,
        transpose_pivot=transpose_pivot,
        combine_metrics=combine_metrics,
        show_rows_total=bool(form_data.get("rowTotals")),
        show_columns_total=bool(form_data.get("colTotals")),
        apply_metrics_on_rows=apply_metrics_on_rows,
    )
    
    # If no subtotals, cumulative columns, or custom calculated columns needed, return as is
    if not row_subtotals and not show_cumulative and not custom_calculated_columns:
        return pivot_result
    
    # Now we need to add selective subtotals, cumulative columns, and custom calculated columns
    # This requires rebuilding the table with custom logic
    result = _add_custom_features(
        pivot_result,
        row_subtotals=row_subtotals,
        row_subtotal_levels=row_subtotal_levels,
        row_subtotal_display_columns=row_subtotal_display_columns,
        show_cumulative=show_cumulative,
        cumulative_names=cumulative_names,
        custom_calculated_columns=custom_calculated_columns,
        metrics=metrics,
        columns=columns,
        rows=rows,  # Pass rows parameter for index name restoration
    )
    
    return result


def _add_custom_features(
    pivot_df: pd.DataFrame,
    row_subtotals: bool,
    row_subtotal_levels: list[int],
    row_subtotal_display_columns: list[int],
    show_cumulative: bool,
    cumulative_names: dict[str, str],
    custom_calculated_columns: list[dict[str, Any]],
    metrics: list[str],
    columns: list[str],
    rows: list[str],  # Add rows parameter for index name restoration
) -> pd.DataFrame:
    """
    Add selective subtotals and cumulative columns to the pivot table.
    This mimics the custom pivot table's JavaScript rendering logic.
    """
    logger = logging.getLogger(__name__)
    
    # If pivot_df doesn't have MultiIndex, return as is
    if not isinstance(pivot_df.index, pd.MultiIndex):
        return pivot_df
    
    # Store cumulative metadata before any operations (to pass through)
    cumulative_metadata = None
    
    # Step 1: Add cumulative columns first (so we can get metadata)
    if show_cumulative:
        pivot_df, cumulative_metadata = _add_cumulative_columns_with_metadata(
            pivot_df, cumulative_names, metrics, columns
        )
    
    # Step 2: Add selective subtotals if enabled
    if row_subtotals and row_subtotal_levels:
        pivot_df = _add_selective_subtotals(pivot_df, row_subtotal_levels, row_subtotal_display_columns)
    
    # Step 3: Add custom calculated columns if enabled
    custom_column_metadata = []
    if custom_calculated_columns:
        pivot_df, custom_column_metadata = _add_custom_calculated_columns(
            pivot_df, custom_calculated_columns, cumulative_names, metrics
        )
    
    # Step 4: Attach metadata at the end (use attrs which is the proper pandas way)
    if cumulative_metadata:
        pivot_df.attrs['_cumulative_metadata'] = cumulative_metadata
    if custom_column_metadata:
        pivot_df.attrs['_custom_column_metadata'] = custom_column_metadata
    
    # CRITICAL: Final check - ensure index names are set correctly before returning
    # This is the last chance to fix index names before Excel export
    if rows and isinstance(pivot_df.index, pd.MultiIndex):
        current_names = list(pivot_df.index.names)
        for i in range(min(len(rows), len(current_names), pivot_df.index.nlevels)):
            if current_names[i] is None or (isinstance(current_names[i], str) and current_names[i].startswith('level_')):
                current_names[i] = rows[i]
        pivot_df.index.names = current_names
    return pivot_df


def _add_selective_subtotals(
    df: pd.DataFrame,
    subtotal_levels: list[int],
    subtotal_display_columns: list[int],
) -> pd.DataFrame:
    """
    Add subtotal rows at specific hierarchy levels.
    This replicates the custom pivot table's selective subtotal feature.
    subtotal_display_columns: list of column indices (in the row hierarchy) that should show subtotal values
    """
    logger = logging.getLogger(__name__)
    
    if not isinstance(df.index, pd.MultiIndex):
        return df
    
    # Get the number of levels in the row index
    num_levels = df.index.nlevels
    
    # Filter subtotal levels to valid ones
    valid_levels = [level for level in subtotal_levels if 0 <= level < num_levels]
    
    if not valid_levels:
        return df
    
    # Reset index FIRST, then do all operations on df_reset
    # CRITICAL: Save original index names before reset_index
    original_index_names = list(df.index.names) if isinstance(df.index, pd.MultiIndex) else [df.index.name] if df.index.name else None
    df_reset = df.reset_index()
    
    index_cols = list(df_reset.columns[:num_levels])
    data_cols = list(df_reset.columns[num_levels:])
    
    # CRITICAL: Filter out existing subtotal rows before processing
    # Subtotal rows typically have "Subtotal" or "Total" strings in index columns
    # We need to work with only the original data rows
    original_row_count = len(df_reset)
    
    # Check each index column for "Subtotal" or "Total" strings
    subtotal_mask = pd.Series([False] * len(df_reset), index=df_reset.index)
    for col in index_cols:
        # Check if column contains "Subtotal" or "Total" strings
        col_str = df_reset[col].astype(str)
        subtotal_mask |= (col_str.str.contains('Subtotal', case=False, na=False) | 
                          col_str.str.contains('^Total', case=False, na=False, regex=True))
    
    df_reset = df_reset[~subtotal_mask].copy()
    
    # CRITICAL: index_cols may contain tuples if MultiIndex columns were reset
    # Convert tuples to strings by taking the first element
    index_cols_clean = []
    for col in index_cols:
        if isinstance(col, tuple):
            # Take the first non-empty element, or the first element if all are empty
            clean_col = next((x for x in col if x and str(x).strip()), col[0] if col else None)
            index_cols_clean.append(clean_col)
        else:
            index_cols_clean.append(col)
    
    # We need to map between clean names and actual column names
    col_name_map = {clean: orig for clean, orig in zip(index_cols_clean, index_cols)}
    
    # Try to convert ALL columns to numeric to see which ones succeed
    # For each column, try conversion and check if most values converted successfully
    numeric_data_cols = []
    numeric_index_cols = []
    
    # Check data columns
    for col in data_cols:
        # Try converting to numeric
        converted = pd.to_numeric(df_reset[col], errors='coerce')
        # If more than 50% of values are numeric (not NaN), consider it numeric
        if converted.notna().sum() / len(converted) > 0.5:
            numeric_data_cols.append(col)
            df_reset[col] = converted.round(2)
            # Replace tiny values with 0
            df_reset[col] = df_reset[col].apply(lambda x: 0.0 if pd.notna(x) and abs(x) < 0.01 else x)
    
    # Check index columns (row hierarchy)
    # CRITICAL: For columns in subtotal_display_columns, we KNOW they should be numeric
    # Even if they have mixed types, we should treat them as numeric for subtotal calculation
    for col_idx, col in enumerate(index_cols):
        # If this column is in subtotal_display_columns, it should be numeric
        is_subtotal_display_col = col_idx in subtotal_display_columns
        
        # Try converting to numeric
        converted = pd.to_numeric(df_reset[col], errors='coerce')
        # If more than 50% of values are numeric (not NaN), consider it numeric
        numeric_ratio = converted.notna().sum() / len(converted) if len(converted) > 0 else 0
        
        # CRITICAL: If column is in subtotal_display_columns, force it to be numeric
        # even if less than 50% are numeric (because we'll filter out non-numeric values when summing)
        if numeric_ratio > 0.5 or is_subtotal_display_col:
            numeric_index_cols.append(col)
            # Only convert if we have numeric values
            if numeric_ratio > 0:
                df_reset[col] = converted.round(2)
                # Replace tiny values with 0
                df_reset[col] = df_reset[col].apply(lambda x: 0.0 if pd.notna(x) and abs(x) < 0.01 else x)
    
    # Collect all rows: originals + subtotals
    all_rows = []
    
    # First, add all original rows with markers
    # Add an order column to preserve original order within each group
    for order, (idx, row) in enumerate(df_reset.iterrows()):
        row_dict = row.to_dict()
        row_dict['_is_subtotal'] = 0
        row_dict['_subtotal_level'] = 999  # High number
        row_dict['_row_order'] = order  # Preserve original order
        all_rows.append(row_dict)
    
    # Then, process groups to add subtotals
    # CRITICAL: Process from deepest level to shallowest (reverse order)
    # This ensures child subtotals are added before parent subtotals,
    # so parent subtotals can correctly calculate their position after all child rows
    for level in reversed(range(num_levels)):
        if level not in valid_levels:
            continue
            
        # Use actual column names (which may be tuples) for groupby
        group_cols = index_cols[:level + 1]
        group_cols_clean = index_cols_clean[:level + 1]
        
        # For each unique group at this level, calculate subtotal
        group_count = 0
        for group_values, group_df in df_reset.groupby(group_cols, sort=False):
            
            # Create subtotal row
            subtotal_row = {}
            
            # CRITICAL: For subtotal rows, we need to:
            # 1. Set group column values (0 to level) - needed for grouping
            # 2. Set deeper columns (level+1 to end) to None EXCEPT for subtotal_display_columns
            # 3. For columns in subtotal_display_columns, calculate and set subtotal values
            
            # Set the group column values (columns 0 to level)
            if isinstance(group_values, tuple):
                for i, col in enumerate(group_cols):
                    subtotal_row[col] = group_values[i]
            else:
                subtotal_row[group_cols[0]] = group_values
            
            # Set deeper levels (columns level+1 to end)
            # CRITICAL: We need to iterate through ALL columns from level+1 to end
            # and check if each column's INDEX (not position in slice) is in subtotal_display_columns
            for col_idx in range(level + 1, len(index_cols)):
                deeper_col = index_cols[col_idx]
                deeper_col_clean = index_cols_clean[col_idx]
                # ONLY show subtotal values if this column index is explicitly in subtotal_display_columns
                if col_idx in subtotal_display_columns:
                    # This column is configured to show subtotal values
                    # CRITICAL: Always try to calculate sum for columns in subtotal_display_columns
                    # These columns should be numeric based on the config
                    
                    try:
                        # Try to convert to numeric and sum
                        numeric_values = pd.to_numeric(group_df[deeper_col], errors='coerce')
                        numeric_count = numeric_values.notna().sum()
                        
                        if numeric_count > 0:
                            # Column has numeric values - calculate sum
                            total = numeric_values.sum()
                            value = round(total, 2) if pd.notna(total) else 0.0
                            subtotal_row[deeper_col] = value
                        else:
                            # No numeric values - try direct sum as fallback
                            total = group_df[deeper_col].sum()
                            value = round(total, 2) if pd.notna(total) else 0.0
                            subtotal_row[deeper_col] = value
                    except Exception as e:
                        subtotal_row[deeper_col] = None
                else:
                    # Not in subtotal_display_columns - set to None
                    subtotal_row[deeper_col] = None
            
            # CRITICAL: After setting all values, we need to set group columns (0 to level) to None
            # for Excel export to match ideal format. But we need them for grouping first.
            # We'll handle this after set_index by storing a marker
            # Actually, we can't do this before set_index because we need the values for grouping
            # So we'll mark this row and handle it in Excel export
            # For now, keep the group values - they're needed for proper grouping
            
            # Calculate sums for all data columns (metrics, cumulative columns, custom calculated columns)
            # CRITICAL: For subtotals, we need to aggregate the data columns correctly
            # Since we're already grouping by group_cols (columns 0 to level), group_df contains
            # all rows that match on those columns. We should sum all rows in the group.
            for col in data_cols:
                if col in numeric_data_cols:
                    # Sum numeric columns and round to 2 decimal places
                    # Convert to numeric first to handle any string values
                    numeric_values = pd.to_numeric(group_df[col], errors='coerce')
                    total = numeric_values.sum()
                    subtotal_row[col] = round(total, 2) if pd.notna(total) else 0.0
                else:
                    # For non-numeric columns in data area, use None
                    subtotal_row[col] = None
            
            # Mark as subtotal for sorting
            # Use 1 for subtotals (to sort after regular rows which have 0)
            # CRITICAL: Calculate max_order from ALL rows in the group (regular + previously added subtotals)
            # This ensures parent subtotals come after all child rows including child subtotals
            group_values_tuple = group_values if isinstance(group_values, tuple) else (group_values,)
            # Find all rows that match this group (including previously added subtotals at child levels)
            matching_rows = [
                r for r in all_rows
                if all(str(r.get(col, '')) == str(val) for col, val in zip(group_cols, group_values_tuple))
            ]
            # Get the maximum order from ALL matching rows (regular + subtotals)
            max_order_in_group = max(
                (r.get('_row_order', 0) for r in matching_rows),
                default=0
            )
            subtotal_row['_is_subtotal'] = 1
            subtotal_row['_subtotal_level'] = level
            # Use a very large offset (1000000) to ensure subtotals always sort after regular rows
            # This prevents any edge cases where max_order + 1 might still be too low
            subtotal_row['_row_order'] = max_order_in_group + 1000000  # After all rows in the group
            
            all_rows.append(subtotal_row)
    
    # Create combined dataframe
    combined = pd.DataFrame(all_rows)
    
    # DEBUG: Check if subtotal rows have values in subtotal_display_columns after DataFrame creation
    if '_is_subtotal' in combined.columns:
        subtotal_rows = combined[combined['_is_subtotal'] == 1]
        if len(subtotal_rows) > 0:
            for idx, row in subtotal_rows.head(3).iterrows():
                for col_idx in subtotal_display_columns:
                    if col_idx < len(index_cols):
                        col = index_cols[col_idx]
                        if col in combined.columns:
                            value = row[col]
    
    # Sort to get subtotals at the END of each group
    # CRITICAL: Different subtotal levels have different group-defining columns:
    # - Level L subtotals have values in columns 0 to L, empty in L+1+
    # - We need to sort by the appropriate group columns for each subtotal level
    # 
    # Solution: Add a helper column that represents the "group key" for sorting.
    # For subtotals at level L, group key = first L+1 columns
    # For regular rows, group key = all index columns
    # Then sort by this group key, then by _is_subtotal, then by remaining columns
    
    # Create group key columns for each subtotal level
    # For each valid subtotal level L, create a group key using columns 0 to L
    # This ensures proper grouping at each level
    for level in valid_levels:
        col_name = f'_group_key_level_{level}'
        group_cols = index_cols[:level + 1]
        combined[col_name] = combined.apply(
            lambda row: tuple(str(row.get(col, '')) for col in group_cols),
            axis=1
        )
    
    # Build sort columns: For each subtotal level, we need to sort by its group key,
    # then by _is_subtotal (but only for rows that belong to that level's group),
    # then move to the next level.
    # 
    # Strategy: Sort by group keys in order (level 1, then level 2, etc.),
    # but after each group key, add a conditional _is_subtotal sort that only applies
    # to rows matching that subtotal level.
    #
    # Actually, simpler: Sort by group key for deepest level first, then work backwards.
    # For each level L, sort by group_key_level_L, then by a flag indicating if this row
    # is a subtotal at level L (1) or not (0), then by remaining criteria.
    #
    # Best approach: Create a helper column for each level that is 1 if the row is a subtotal
    # at that level, 0 otherwise. Then sort by group_key_level_L, then by is_subtotal_at_level_L.
    
    # Create helper columns for each subtotal level
    for level in valid_levels:
        col_name = f'_is_subtotal_at_level_{level}'
        combined[col_name] = combined.apply(
            lambda row: 1 if (row.get('_is_subtotal', 0) == 1 and row.get('_subtotal_level', -1) == level) else 0,
            axis=1
        )
    
    # Build sort columns: For each level (from shallowest to deepest),
    # sort by group key, then by is_subtotal_at_that_level, then move to next level
    # Finally sort by _is_subtotal (for any remaining cases) and _row_order
    sort_cols = []
    ascending_list = []
    
    for level in sorted(valid_levels):  # Process from shallowest to deepest
        sort_cols.append(f'_group_key_level_{level}')
        ascending_list.append(True)
        sort_cols.append(f'_is_subtotal_at_level_{level}')
        ascending_list.append(True)  # 0 before 1 = regular before subtotal at this level
    
    # Add final _is_subtotal and _row_order as tiebreakers
    sort_cols.extend(['_is_subtotal', '_row_order'])
    ascending_list.extend([True, True])
    
    # Remove group key columns and helper columns after sorting
    group_key_cols = [f'_group_key_level_{level}' for level in valid_levels]
    helper_cols = [f'_is_subtotal_at_level_{level}' for level in valid_levels]
    
    combined = combined.sort_values(sort_cols, ascending=ascending_list, kind='mergesort')
    
    # Remove helper columns
    combined = combined.drop(columns=group_key_cols + helper_cols)
    
    # CRITICAL: Before removing helper columns, we need to modify index values for subtotal rows
    # For subtotal rows, set group columns (0 to level) to None to match ideal Excel format
    # But we need to do this AFTER setting the index, so we'll do it in a different way
    
    # Keep helper columns temporarily for identifying subtotal rows
    # We'll remove them after modifying index values
    
    # Ensure proper column order (including helper columns for now)
    all_cols = index_cols + data_cols + ['_is_subtotal', '_subtotal_level', '_row_order']
    combined = combined[[col for col in all_cols if col in combined.columns]]
    
    # CRITICAL: Before processing, remove any "Subtotal" strings from index columns
    # These should only be in data columns, not index columns
    for col in index_cols:
        if col in combined.columns:
            # Replace "Subtotal" strings with None/empty for proper handling
            combined[col] = combined[col].replace('Subtotal', None, regex=False)
            combined[col] = combined[col].replace('', None, regex=False)
    
    # Ensure numeric columns maintain proper types and formatting
    for col in data_cols:
        # Check if this column should be numeric based on original df_reset
        if col in numeric_data_cols:
            # Convert to numeric, coercing errors (like "Subtotal" text) to NaN
            combined[col] = pd.to_numeric(combined[col], errors='coerce')
            # Round to 2 decimal places
            combined[col] = combined[col].round(2)
            # Replace NaN and tiny values (< 0.001) with 0.0
            combined[col] = combined[col].apply(
                lambda x: 0.0 if pd.isna(x) or abs(x) < 0.001 else x
            )
    
    # CRITICAL: Before setting index, ensure that subtotal rows have proper values
    # Replace pd.NA with None for proper handling
    for col in index_cols:
        if col in combined.columns:
            # Replace "Subtotal" strings with None
            combined[col] = combined[col].replace('Subtotal', None, regex=False)
            # Replace pd.NA with None
            combined[col] = combined[col].replace(pd.NA, None)
            # Replace empty strings with None
            combined[col] = combined[col].replace('', None)
    
    # CRITICAL: Set MultiIndex back for row index FIRST
    # We need to keep group values for proper index structure
    try:
        combined = combined.set_index(index_cols)
    except Exception as e:
        raise
    
    # CRITICAL: After setting index, modify index values for subtotal rows
    # For subtotal rows, set group columns (0 to level) to None to match ideal Excel format
    # BUT preserve values in subtotal_display_columns (6-9)
    # We need to reset index, modify values, then set index again
    if '_is_subtotal' in combined.columns and '_subtotal_level' in combined.columns:
        # CRITICAL: Before reset_index, check if subtotal values exist in the index
        # If they're in the MultiIndex, they'll be preserved when we reset_index()
        # But we need to make sure they're actually there
        
        # Reset index to modify values
        combined_reset = combined.reset_index()
        
        # CRITICAL: Check values in subtotal_display_columns BEFORE modifying
        # If they're None, it means they were never set correctly
        # In that case, we need to recalculate them
        for idx, row in combined_reset.iterrows():
            if row.get('_is_subtotal', 0) == 1:
                subtotal_level = row.get('_subtotal_level', -1)
                if subtotal_level >= 0:
                    # Check if values in subtotal_display_columns are None
                    # If so, we need to recalculate them from the original data
                    needs_recalc = False
                    for col_idx in subtotal_display_columns:
                        if col_idx < len(index_cols):
                            col = index_cols[col_idx]
                            if col in combined_reset.columns:
                                if pd.isna(combined_reset.at[idx, col]) or combined_reset.at[idx, col] is None:
                                    needs_recalc = True
                                    break
                    
                    # If values are missing, we can't recalculate here because we don't have access to group_df
                    # So we'll just skip this row
                    if needs_recalc:
                        pass
        
        # Modify group columns for subtotal rows
        # CRITICAL: Only set group columns (0 to level) to None
        # DO NOT modify columns in subtotal_display_columns - they should keep their values
        for idx, row in combined_reset.iterrows():
            if row.get('_is_subtotal', 0) == 1:
                subtotal_level = row.get('_subtotal_level', -1)
                if subtotal_level >= 0:
                    # This is a subtotal row at level subtotal_level
                    # Set group columns (0 to subtotal_level) to None
                    # BUT skip columns that are in subtotal_display_columns
                    for i in range(subtotal_level + 1):
                        if i < len(index_cols):
                            # Skip if this column is in subtotal_display_columns
                            if i not in subtotal_display_columns:
                                col = index_cols[i]
                                if col in combined_reset.columns:
                                    combined_reset.at[idx, col] = None
        
        # Set index back
        combined = combined_reset.set_index(index_cols)
        
        # Remove helper columns if they still exist
        cols_to_remove = ['_is_subtotal', '_subtotal_level', '_row_order']
        for col in cols_to_remove:
            if col in combined.columns:
                combined = combined.drop(columns=[col])
    
    # CRITICAL: Restore original index names after set_index
    # set_index uses column names as index names, but we need the original index names
    if original_index_names and isinstance(combined.index, pd.MultiIndex):
        # Restore the original index names
        current_names = list(combined.index.names)
        for i in range(min(len(original_index_names), len(current_names), combined.index.nlevels)):
            if original_index_names[i] is not None:
                current_names[i] = original_index_names[i]
        combined.index.names = current_names
    
    # CRITICAL: Recreate MultiIndex for columns if original had it
    if isinstance(df.columns, pd.MultiIndex):
        # data_cols are tuples, but index_cols might be tuples or strings
        # We need to ensure all columns are tuples before converting to MultiIndex
        new_columns = []
        for col in combined.columns:
            if isinstance(col, tuple):
                new_columns.append(col)
            elif isinstance(col, str):
                # If it's a string, convert it to a tuple for MultiIndex compatibility
                new_columns.append((col,))
            else:
                # For other types, convert to tuple
                new_columns.append((str(col),))
        
        # Now convert to MultiIndex - all elements should be tuples now
        try:
            combined.columns = pd.MultiIndex.from_tuples(new_columns)
        except (TypeError, ValueError) as e:
            raise
    
    # Preserve cumulative metadata if it exists
    if hasattr(df, 'attrs') and '_cumulative_metadata' in df.attrs:
        combined.attrs['_cumulative_metadata'] = df.attrs['_cumulative_metadata']
    
    return combined


def _add_cumulative_columns_with_metadata(
    df: pd.DataFrame,
    cumulative_names: dict[str, str],
    metrics: list[str],
    columns: list[str],
) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """
    Add cumulative sum columns after each metric with formula-based calculation.
    Returns the DataFrame and metadata separately to avoid pandas attribute issues.
    """
    logger = logging.getLogger(__name__)
    
    cumulative_metadata = []
    
    # Check if we have MultiIndex columns (typical for pivot tables with metrics)
    if not isinstance(df.columns, pd.MultiIndex):
        # Simple case: just add cumulative sum of all columns
        cumulative_col_name = cumulative_names.get("cumulative", "Cumulative")
        df[cumulative_col_name] = df.sum(axis=1)
        return df, cumulative_metadata
    
    # MultiIndex columns - need to add cumulative column after each metric
    # Get the column levels
    col_levels = df.columns.nlevels
    
    # Round all numeric values to 2 decimal places first
    for col in df.columns:
        if pd.api.types.is_numeric_dtype(df[col]):
            # Convert Decimal to float first, then round
            df[col] = pd.to_numeric(df[col], errors='coerce').round(2)
    
    # If first level is 'Metric', we have metrics as the first level
    if col_levels >= 2:
        # Group columns by metric
        metric_groups = {}
        for col in df.columns:
            metric = col[0]  # First level is the metric
            if metric not in metric_groups:
                metric_groups[metric] = []
            metric_groups[metric].append(col)
        
        # Build new column structure with cumulative columns
        new_columns = []
        new_data = {}
        
        # Store metadata for Excel export (which columns to make interactive)
        cumulative_metadata = []
        
        for metric in metrics:
            if metric in metric_groups:
                # Add all columns for this metric
                month_cols = []
                for col in metric_groups[metric]:
                    new_columns.append(col)
                    new_data[col] = df[col]
                    month_cols.append(col)
                
                # Add cumulative column for this metric
                cumulative_key = f"cumulative_{metric}"
                cumulative_col_name = cumulative_names.get(cumulative_key, f"{metric} Cumulative")
                
                # Create the cumulative column MultiIndex tuple
                # Use None for secondary levels to make them empty in Excel
                if col_levels == 2:
                    cumulative_col = (cumulative_col_name, None)
                else:
                    cumulative_col = (cumulative_col_name,) + (None,) * (col_levels - 1)
                new_columns.append(cumulative_col)
                
                # For now, calculate full cumulative sum (we'll make it dynamic in Excel)
                # Calculate row-wise cumulative sum across all months
                metric_df = df[metric_groups[metric]]
                # Convert to numeric first to handle Decimal types
                cumulative_sum = pd.to_numeric(metric_df.sum(axis=1), errors='coerce').round(2)
                new_data[cumulative_col] = cumulative_sum
                
                # Store metadata for Excel processing
                cumulative_metadata.append({
                    'cumulative_col': cumulative_col,
                    'month_cols': month_cols,
                    'metric': metric
                })
        
        # Create new dataframe with cumulative columns
        result_df = pd.DataFrame(new_data)
        result_df.columns = pd.MultiIndex.from_tuples(new_columns, names=df.columns.names)
        result_df.index = df.index
        
        
        return result_df, cumulative_metadata
    
    return df, cumulative_metadata


def _add_custom_calculated_columns(
    df: pd.DataFrame,
    custom_calculated_columns: list[dict[str, Any]],
    cumulative_names: dict[str, str],
    metrics: list[str],
) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """
    Add custom calculated columns to the pivot table.
    Formulas can reference columns using [ColumnName] syntax.
    Returns the DataFrame and metadata for Excel export.
    """
    import re
    logger = logging.getLogger(__name__)
    
    custom_column_metadata = []
    
    if not custom_calculated_columns:
        return df, custom_column_metadata
    
    # Reset index to work with columns directly
    # CRITICAL: Save the actual column names from reset_index before processing
    if isinstance(df.index, pd.MultiIndex):
        df_reset = df.reset_index()
        # Get the actual column names from the reset DataFrame (these may be tuples)
        index_cols_actual = list(df_reset.columns[:df.index.nlevels])
    else:
        df_reset = df.copy()
        index_cols_actual = []
    
    # Create a mapping of display names to actual column names
    # This helps map "YTD Budget" to the actual cumulative column name
    column_name_map = {}
    
    # Map cumulative column display names
    for key, display_name in cumulative_names.items():
        if key.startswith('cumulative_'):
            column_name_map[display_name] = key
    
    # Also map metric names directly
    for metric in metrics:
        column_name_map[metric] = metric
    
    # Build a comprehensive map of all available columns for Excel formula generation
    # This includes all columns in the DataFrame, mapped by their display names
    available_columns_map = {}
    if isinstance(df.columns, pd.MultiIndex):
        for col_tuple in df.columns:
            if isinstance(col_tuple, tuple):
                # For MultiIndex, use the first level (metric name) as the key
                # Also check all levels for matches
                for level in col_tuple:
                    if level and level not in available_columns_map:
                        available_columns_map[level] = col_tuple
                # Also use the full first level as key
                if col_tuple[0] and col_tuple[0] not in available_columns_map:
                    available_columns_map[col_tuple[0]] = col_tuple
    else:
        for col in df.columns:
            available_columns_map[col] = col
    
    # Merge available columns into column_name_map
    column_name_map.update(available_columns_map)
    
    # For each custom calculated column
    for calc_col in custom_calculated_columns:
        col_name = calc_col.get('name', '')
        formula = calc_col.get('formula', '')
        
        if not col_name or not formula:
            continue
        
        
        # Parse formula and evaluate for each row
        def evaluate_formula(row):
            try:
                # Replace [ColumnName] with actual values from the row
                processed_formula = formula
                
                # Find all column references in [ColumnName] format
                pattern = r'\[([^\]]+)\]'
                matches = re.findall(pattern, formula)
                
                # Replace each match with the actual value
                for match in matches:
                    col_ref = match.strip()
                    # Try to find the column in the DataFrame
                    # First try direct match, then try mapped name
                    value = None
                    
                    if col_ref in df_reset.columns:
                        value = row[col_ref]
                    elif col_ref in column_name_map:
                        mapped_col = column_name_map[col_ref]
                        if mapped_col in df_reset.columns:
                            value = row[mapped_col]
                    
                    # If still not found, try to find by partial match (for MultiIndex columns)
                    if value is None:
                        for col in df_reset.columns:
                            if isinstance(col, tuple):
                                # For MultiIndex, check if any level matches
                                if col_ref in col or any(col_ref in str(level) for level in col):
                                    value = row[col]
                                    break
                            elif str(col) == col_ref:
                                value = row[col]
                                break
                    
                    # Replace in formula
                    if value is not None:
                        num_value = float(value) if pd.notna(value) else 0.0
                        processed_formula = processed_formula.replace(f'[{match}]', str(num_value))
                    else:
                        processed_formula = processed_formula.replace(f'[{match}]', '0')
                
                # Evaluate the formula safely
                # Only allow basic arithmetic operations
                allowed_chars = set('0123456789+-*/(). ')
                if all(c in allowed_chars for c in processed_formula):
                    result = eval(processed_formula)  # pylint: disable=eval-used
                    return round(float(result), 2) if pd.notna(result) else 0.0
                else:
                    return 0.0
            except Exception as e:
                return 0.0
        
        # Store metadata for Excel export (we'll write formulas in Excel, not values)
        # For now, set values to 0 as placeholder - Excel will overwrite with formulas
        df_reset[col_name] = 0.0
        
        # Build a map of column names to actual column tuples for Excel export
        # This ensures we can find columns even if they're in MultiIndex format
        # Prioritize primary metrics (not time-split) over time-split columns
        column_tuple_map = {}
        if isinstance(df.columns, pd.MultiIndex):
            # First pass: identify primary metrics (not time-split)
            primary_metrics = set()
            for col_tuple in df.columns:
                if isinstance(col_tuple, tuple) and len(col_tuple) >= 2:
                    is_primary = (
                        col_tuple[0] and 
                        (col_tuple[1] is None or col_tuple[1] == '' or str(col_tuple[1]).strip() == '')
                    )
                    if is_primary and col_tuple[0]:
                        primary_metrics.add(str(col_tuple[0]).strip())
            
            
            # Second pass: build map, prioritizing primary metrics
            for col_tuple in df.columns:
                if isinstance(col_tuple, tuple):
                    is_primary_metric = (
                        len(col_tuple) >= 2 and 
                        col_tuple[0] and 
                        str(col_tuple[0]).strip() in primary_metrics
                    )
                    
                    # Map each level to the tuple
                    for level_idx, level in enumerate(col_tuple):
                        if level:
                            level_str = str(level).strip()
                            # For primary metrics, always overwrite
                            if is_primary_metric and level_idx == 0:
                                column_tuple_map[level_str] = col_tuple
                            elif level_str not in column_tuple_map:
                                column_tuple_map[level_str] = col_tuple
                    
                    # Also map first level
                    if col_tuple[0]:
                        first_level = str(col_tuple[0]).strip()
                        # Always overwrite for primary metrics
                        if is_primary_metric or first_level not in column_tuple_map:
                            column_tuple_map[first_level] = col_tuple
        else:
            for col in df.columns:
                column_tuple_map[str(col)] = col
        
        # Store metadata
        custom_column_metadata.append({
            'column_name': col_name,
            'formula': formula,
            'column_name_map': column_name_map.copy(),  # Store mapping for Excel formula generation
            'column_tuple_map': column_tuple_map,  # Store actual column tuples for direct lookup
        })
    
    # Set index back if it was MultiIndex
    # CRITICAL: Use the actual column names from reset_index, not the index names
    if isinstance(df.index, pd.MultiIndex) and index_cols_actual:
        df_reset = df_reset.set_index(index_cols_actual)
    
    # Preserve column structure if original had MultiIndex
    if isinstance(df.columns, pd.MultiIndex):
        # Get the number of levels
        col_levels = df.columns.nlevels
        
        # Create new column structure
        col_tuples = []
        
        # Add all original columns
        for col in df.columns:
            if isinstance(col, tuple):
                col_tuples.append(col)
            else:
                col_tuples.append((col,))
        
        # Add custom columns with same number of levels, but None for secondary levels
        # This ensures they don't show month-year pairs in Excel
        for calc_col in custom_calculated_columns:
            col_name = calc_col.get('name', '')
            if col_name:
                if col_levels == 2:
                    col_tuples.append((col_name, None))
                else:
                    col_tuples.append((col_name,) + (None,) * (col_levels - 1))
        
        df_reset.columns = pd.MultiIndex.from_tuples(col_tuples, names=df.columns.names if hasattr(df.columns, 'names') else None)
    
    return df_reset, custom_column_metadata


def table(
    df: pd.DataFrame,
    form_data: dict[str, Any],
    datasource: Optional[  # pylint: disable=unused-argument
        Union["BaseDatasource", "Query"]
    ] = None,
) -> pd.DataFrame:
    """
    Table.
    """
    # apply `d3NumberFormat` to columns, if present
    column_config = form_data.get("column_config", {})
    for column, config in column_config.items():
        if "d3NumberFormat" in config:
            format_ = "{:" + config["d3NumberFormat"] + "}"
            try:
                df[column] = df[column].apply(format_.format)
            except Exception:  # pylint: disable=broad-except
                # if we can't format the column for any reason, send as is
                pass

    return df


post_processors = {
    "pivot_table_v2": pivot_table_v2,
    "custom_pivot_table": custom_pivot_table,
    "table": table,
}


def apply_post_process(
    result: dict[Any, Any],
    form_data: Optional[dict[str, Any]] = None,
    datasource: Optional[Union["BaseDatasource", "Query"]] = None,
) -> dict[Any, Any]:
    form_data = form_data or {}

    viz_type = form_data.get("viz_type")
    
    if viz_type not in post_processors:
        return result

    post_processor = post_processors[viz_type]

    for query in result["queries"]:
        if query["result_format"] not in (rf.value for rf in ChartDataResultFormat):
            raise Exception(  # pylint: disable=broad-exception-raised
                f"Result format {query['result_format']} not supported"
            )

        data = query["data"]

        if isinstance(data, str):
            data = data.strip()

        if not data:
            # do not try to process empty data
            continue

        if query["result_format"] == ChartDataResultFormat.JSON:
            df = pd.DataFrame.from_dict(data)
        elif query["result_format"] == ChartDataResultFormat.CSV:
            df = pd.read_csv(StringIO(data))
        elif query["result_format"] == ChartDataResultFormat.XLSX:
            # For XLSX format with POST_PROCESSED, data comes as a list of dicts
            if isinstance(data, list):
                if len(data) > 0:
                    df = pd.DataFrame(data)
                else:
                    df = pd.DataFrame()
            elif isinstance(data, dict):
                df = pd.DataFrame.from_dict(data)
            else:
                # Data is already in bytes format (shouldn't happen for POST_PROCESSED)
                df = pd.DataFrame()
            
            # CRITICAL: For custom_pivot_table, the data coming in is RAW (not pivoted yet)
            # The original_colnames metadata is from the raw data, not the pivoted result
            # We should NOT try to reconstruct MultiIndex from raw data metadata
            # Instead, let the post-processor create the pivot structure, then use that
            
            # Check if columns are tuple strings (from a previously pivoted structure)
            # If so, reconstruct MultiIndex. Otherwise, treat as raw data.
            has_tuple_strings = any(
                isinstance(col, str) and col.startswith('(') and col.endswith(')')
                for col in df.columns
            )
            
            if has_tuple_strings:
                # Data is already pivoted (tuple-string keys from previous export)
                original_colnames = query.get("colnames", [])
                original_indexnames = query.get("indexnames", [])
                
                # Build mapping from dict keys to parsed tuples
                dict_key_to_tuple = {}
                for col in df.columns:
                    if isinstance(col, str) and col.startswith('(') and col.endswith(')'):
                        try:
                            parsed = ast.literal_eval(col)
                            dict_key_to_tuple[col] = parsed if isinstance(parsed, tuple) else col
                        except (ValueError, SyntaxError):
                            dict_key_to_tuple[col] = col
                    else:
                        dict_key_to_tuple[col] = col
                
                # Reconstruct using original_colnames if available and matching
                if original_colnames and len(original_colnames) == len(df.columns):
                    col_mapping = {}
                    used_orig_cols = set()
                    
                    # Match dict keys to original columns
                    for dict_key in df.columns:
                        parsed_tuple = dict_key_to_tuple.get(dict_key, dict_key)
                        for orig_col in original_colnames:
                            if orig_col not in used_orig_cols:
                                if isinstance(orig_col, tuple) and isinstance(parsed_tuple, tuple):
                                    if orig_col == parsed_tuple:
                                        col_mapping[dict_key] = orig_col
                                        used_orig_cols.add(orig_col)
                                        break
                                elif orig_col == parsed_tuple:
                                    col_mapping[dict_key] = orig_col
                                    used_orig_cols.add(orig_col)
                                    break
                    
                    if col_mapping:
                        df = df.rename(columns=col_mapping)
                    df.columns = original_colnames
                
                # Reconstruct MultiIndex if columns are tuples
                if len(df.columns) > 0 and isinstance(df.columns[0], tuple):
                    df.columns = pd.MultiIndex.from_tuples(df.columns)
                
                # Reconstruct index if needed
                if original_indexnames and len(original_indexnames) == len(df.index):
                    if isinstance(original_indexnames[0], tuple):
                        df.index = pd.MultiIndex.from_tuples(original_indexnames)
                    else:
                        df.index = pd.Index(original_indexnames)
            else:
                # Raw data - apply verbose_map but don't try to reconstruct MultiIndex
                # The post-processor will create the pivot structure
                if datasource and datasource.data.get("verbose_map"):
                    verbose_map = datasource.data["verbose_map"]
                    df.columns = [verbose_map.get(col, col) for col in df.columns]
            
            # Ensure numeric columns are properly typed (not strings with excessive decimals)
            for col in df.columns:
                if df[col].dtype == 'object':
                    numeric_series = pd.to_numeric(df[col], errors='coerce')
                    if numeric_series.notna().sum() / len(df) > 0.5:
                        df[col] = numeric_series

        # Apply post-processor to get processed DataFrame
        processed_df = post_processor(df, form_data, datasource)

        # convert all columns to verbose (label) name (for non-XLSX formats)
        if datasource and query["result_format"] != ChartDataResultFormat.XLSX:
            pass

        query["colnames"] = list(processed_df.columns)
        query["indexnames"] = list(processed_df.index)
        query["coltypes"] = extract_dataframe_dtypes(processed_df, datasource)
        query["rowcount"] = len(processed_df.index)

        # For XLSX format, we want to preserve the hierarchical structure
        # For JSON/CSV, we need to flatten it
        if query["result_format"] == ChartDataResultFormat.XLSX:
            # Keep the MultiIndex structure for Excel
            # Excel will display it with proper hierarchy
            import logging
            logger = logging.getLogger(__name__)
            
            config = current_app.config
            excel.apply_column_types(processed_df, query["coltypes"])
            
            
            # Check if this DataFrame has cumulative or custom column metadata (from custom_pivot_table)
            # Metadata is stored in attrs (the pandas-approved way)
            cumulative_metadata = processed_df.attrs.get('_cumulative_metadata')
            custom_column_metadata = processed_df.attrs.get('_custom_column_metadata', [])
            if cumulative_metadata or custom_column_metadata:
                # Use enhanced Excel export with dropdowns and formulas
                query["data"] = excel.df_to_excel_with_cumulative_dropdowns(
                    processed_df, 
                    {
                        'cumulative_metadata': cumulative_metadata,
                        'custom_column_metadata': custom_column_metadata,
                    },
                    **config["EXCEL_EXPORT"]
                )
            else:
                # Use standard Excel export
                query["data"] = excel.df_to_excel(processed_df, **config["EXCEL_EXPORT"])
        else:
            # Flatten hierarchical columns/index for JSON/CSV since they are represented as
            # `Tuple[str]`. Otherwise encoding to JSON later will fail because
            # maps cannot have tuples as their keys in JSON.
            processed_df.columns = [
                " ".join(str(name) for name in column).strip()
                if isinstance(column, tuple)
                else column
                for column in processed_df.columns
            ]
            processed_df.index = [
                " ".join(str(name) for name in index).strip()
                if isinstance(index, tuple)
                else index
                for index in processed_df.index
            ]

            if query["result_format"] == ChartDataResultFormat.JSON:
                query["data"] = processed_df.to_dict()
            elif query["result_format"] == ChartDataResultFormat.CSV:
                buf = StringIO()
                processed_df.to_csv(buf)
                buf.seek(0)
                query["data"] = buf.getvalue()

    return result
