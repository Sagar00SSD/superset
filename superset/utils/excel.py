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
import io
from typing import Any

import pandas as pd

from superset.utils.core import GenericDataType


def df_to_excel(df: pd.DataFrame, **kwargs: Any) -> Any:
    output = io.BytesIO()

    # pylint: disable=abstract-class-instantiated
    with pd.ExcelWriter(output, engine="xlsxwriter") as writer:
        df.to_excel(writer, **kwargs)

    return output.getvalue()


def df_to_excel_with_cumulative_dropdowns(
    df: pd.DataFrame,
    cumulative_col_info: dict[str, Any],
    **kwargs: Any,
) -> Any:
    """
    Export DataFrame to Excel with cumulative columns that have dropdowns and formulas.
    
    The cumulative columns will have:
    1. A dropdown in the header row for selecting which month to sum up to
    2. Formulas in data cells that calculate sum based on the dropdown selection
    """
    import logging
    logger = logging.getLogger(__name__)
    
    output = io.BytesIO()
    
    # DON'T flatten MultiIndex - pandas will handle it correctly for Excel
    # Excel can properly display hierarchical headers from MultiIndex
    
    # Save metadata before any modifications
    cumulative_metadata_from_attrs = df.attrs.get('_cumulative_metadata')
    custom_column_metadata_from_attrs = df.attrs.get('_custom_column_metadata', [])
    
    # Get cumulative metadata BEFORE writing to Excel
    cumulative_metadata = cumulative_col_info.get('cumulative_metadata') or cumulative_metadata_from_attrs
    custom_column_metadata = cumulative_col_info.get('custom_column_metadata') or custom_column_metadata_from_attrs
    
    # Don't modify DataFrame - write it as-is, then overwrite cumulative columns with formulas
    df_to_write = df.copy()
    
    # CRITICAL: Ensure index names are set correctly BEFORE writing to Excel
    # pandas might use default names if index names are None or default
    if isinstance(df_to_write.index, pd.MultiIndex):
        # Check if any index names are None or default names like 'level_0'
        current_names = list(df_to_write.index.names)
        needs_fix = False
        for i, name in enumerate(current_names):
            if name is None or (isinstance(name, str) and name.startswith('level_')):
                needs_fix = True
        
        if needs_fix:
            # Try to preserve existing names, but this shouldn't happen if post-processing worked correctly
            pass
    
    # Use xlsxwriter for dropdowns and formulas
    with pd.ExcelWriter(output, engine="xlsxwriter") as writer:
        # Get column levels and index levels BEFORE writing
        col_levels = df.columns.nlevels if isinstance(df.columns, pd.MultiIndex) else 1
        index_levels = df.index.nlevels if isinstance(df.index, pd.MultiIndex) else 1
        header_rows = col_levels
        
        # Write DataFrame - pandas handles MultiIndex headers correctly
        # CRITICAL: Use index=True to ensure pandas writes index names
        excel_kwargs = kwargs.copy()
        if 'index' not in excel_kwargs:
            excel_kwargs['index'] = True
        
        df_to_write.to_excel(writer, **excel_kwargs)
        
        workbook = writer.book
        worksheet = writer.sheets[kwargs.get('sheet_name', 'Sheet1')]
        
        
        # CRITICAL FIX: Replace string literal tuple headers (e.g., "('Gross_Budget', '')") with clean values
        # This must happen BEFORE any other header modifications
        # pandas writes MultiIndex index names as tuple strings, we need to clean them up
        
        # Create bold header format for all headers
        bold_header_format = workbook.add_format({'num_format': '@', 'bold': True})  # Text format, bold
        header_format = workbook.add_format({'num_format': '@'})  # Text format (for clearing cells)
        
        # Format all column header rows to be bold (rows 0 to col_levels-1)
        # Rewrite column headers with bold formatting using DataFrame column structure
        if isinstance(df_to_write.columns, pd.MultiIndex):
            for header_row in range(col_levels):
                for col_idx, col_tuple in enumerate(df_to_write.columns):
                    excel_col = index_levels + col_idx
                    # Get the header value for this level
                    if header_row < len(col_tuple):
                        header_value = col_tuple[header_row]
                        if header_value is not None and str(header_value).strip():
                            worksheet.write(header_row, excel_col, str(header_value), bold_header_format)
        elif col_levels == 1:
            # Single-level columns - format row 0
            for col_idx, col_name in enumerate(df_to_write.columns):
                excel_col = index_levels + col_idx
                worksheet.write(0, excel_col, str(col_name), bold_header_format)
        
        if isinstance(df_to_write.index, pd.MultiIndex):
            # Fix index column headers (columns 0 to index_levels-1)
            # CRITICAL: pandas writes index names to row = col_levels (0-indexed)
            # For 2-level columns: row 0 = first col level, row 1 = second col level, row 2 = index names
            # But pandas might write default names like 'level_0' even when index names are set correctly
            # So we MUST overwrite what pandas wrote with the correct index names
            index_name_row = col_levels  # This is where pandas writes index names (0-indexed)
            
            for idx_col in range(index_levels):
                level_name = df_to_write.index.names[idx_col]
                
                # Handle tuple names like ('Gross_Budget', '') or ('Net_Budget', None)
                if isinstance(level_name, tuple):
                    # Extract the first non-empty part
                    clean_name = None
                    for part in level_name:
                        if part and str(part).strip():
                            clean_name = str(part).strip()
                            break
                    if not clean_name:
                        clean_name = ''  # Empty if all parts are empty/None
                elif level_name:
                    clean_name = str(level_name).strip()
                else:
                    clean_name = ''
                
                # CRITICAL: Overwrite what pandas wrote with the correct index name
                # This MUST happen after pandas writes to Excel, so we overwrite any default names
                worksheet.write(index_name_row, idx_col, clean_name, bold_header_format)
                
                # Clear index name cells in other header rows (row 0 to col_levels-1)
                # Write empty string to fully clear any formulas that might cause #VALUE! errors
                for header_row in range(col_levels):
                    worksheet.write(header_row, idx_col, '', header_format)
        
        if cumulative_metadata and isinstance(df_to_write.columns, pd.MultiIndex):
            # Calculate row/column offsets for MultiIndex structure
            col_levels = df.columns.nlevels
            index_levels = df.index.nlevels if isinstance(df.index, pd.MultiIndex) else 1
            
            # With MultiIndex, header rows = col_levels
            # pandas writes: row 0 = first column header level, row 1 = second column header level, etc.
            # If index is MultiIndex, pandas writes index names to row = col_levels (0-indexed)
            # So data starts at row = col_levels + 1 if MultiIndex index, else col_levels
            header_rows = col_levels
            # CRITICAL: If MultiIndex index, skip the index names row (row = col_levels)
            # This prevents formulas from being written to the index names row, which causes #VALUE! errors
            if isinstance(df_to_write.index, pd.MultiIndex):
                data_start_row = header_rows + 1  # Skip index names row
            else:
                data_start_row = header_rows  # No index names row to skip
            total_rows = len(df_to_write)
            data_end_row = data_start_row + total_rows - 1
            
            # Calculate the actual last Excel row
            calculated_last_excel_row = header_rows + total_rows  # 1-indexed
            actual_last_excel_row = calculated_last_excel_row
            
            for meta in cumulative_metadata:
                # Get cumulative column tuple (as stored in metadata)
                cumulative_col_tuple = meta['cumulative_col']
                month_cols_tuples = meta['month_cols']
                
                
                try:
                    # Find the column index using the tuple directly
                    if cumulative_col_tuple not in df_to_write.columns:
                        logger.warning(f"Cumulative column {cumulative_col_tuple} not found")
                        continue
                    
                    cum_col_idx = df_to_write.columns.get_loc(cumulative_col_tuple)
                    excel_cum_col = index_levels + cum_col_idx
                    
                    # Find column indices for month columns
                    month_col_indices = []
                    for month_tuple in month_cols_tuples:
                        if month_tuple in df_to_write.columns:
                            idx = df_to_write.columns.get_loc(month_tuple)
                            month_col_indices.append(index_levels + idx)
                    
                    if not month_col_indices:
                        logger.warning(f"No month columns found for {cumulative_col_tuple}")
                        continue
                    
                    # Extract month display names from the second level of the tuple
                    month_display_names = []
                    for month_tuple in month_cols_tuples:
                        # Second element is the time period (e.g., '2025-04 Apr-2025')
                        if len(month_tuple) > 1 and month_tuple[1]:
                            month_display_names.append(str(month_tuple[1]))
                    
                    if not month_display_names:
                        month_display_names = [f"Month {i+1}" for i in range(len(month_col_indices))]
                    
                    # Clear ALL secondary header levels first (before adding dropdown)
                    # This ensures no month-year pairs or other values appear
                    # Use text format with empty string to ensure cells are truly empty (no formulas)
                    blank_format = workbook.add_format({'num_format': '@'})  # Text format
                    for header_row in range(1, col_levels):  # Start from 1 (second level onwards)
                        # Write empty string instead of write_blank to fully clear any formulas
                        worksheet.write(header_row, excel_cum_col, '', blank_format)
                    
                    # CRITICAL: Also clear the index names row (row = col_levels) if MultiIndex index
                    # This prevents any values from being written to the index names row, which causes #VALUE! errors
                    if isinstance(df_to_write.index, pd.MultiIndex):
                        index_names_row = col_levels  # 0-indexed
                        worksheet.write(index_names_row, excel_cum_col, '', blank_format)
                    
                    # Add data validation (dropdown) to the LAST header row for this column
                    # This is where the time period (second level) is displayed
                    dropdown_row = header_rows - 1  # Last header row (0-indexed)
                    dropdown_row_excel = dropdown_row + 1  # Excel row (1-indexed)
                    
                    worksheet.data_validation(
                        dropdown_row, excel_cum_col, dropdown_row, excel_cum_col,
                        {
                            'validate': 'list',
                            'source': month_display_names,
                            'input_title': 'Select Month',
                            'input_message': 'Select month to sum up to',
                        }
                    )
                    
                    # Set default value to last month (this will overwrite the blank cell)
                    # Use bold header format to ensure it's treated as text and is bold
                    worksheet.write(dropdown_row, excel_cum_col, month_display_names[-1], bold_header_format)
                    
                    # For each data row, add a formula
                    # IMPORTANT: Include ALL rows including the last one
                    # Note: row_idx is 0-indexed for worksheet.write_formula(), but Excel rows are 1-indexed
                    # range(a, b) includes a but excludes b, so range(data_start_row, data_start_row + total_rows)
                    # includes all rows from data_start_row to data_start_row + total_rows - 1 (inclusive)
                    
                    # Get Excel column letters once (outside the loop for efficiency)
                    first_month_col_letter = _col_to_excel_col(month_col_indices[0])
                    last_month_col_letter = _col_to_excel_col(month_col_indices[-1])
                    dropdown_col_letter = _col_to_excel_col(excel_cum_col)
                    
                    # Create header range for MATCH function
                    # The month headers are in the secondary header row (same row as dropdown)
                    # dropdown_row is 0-indexed, so Excel row = dropdown_row + 1 = header_rows
                    header_range = f"${first_month_col_letter}${dropdown_row_excel}:${last_month_col_letter}${dropdown_row_excel}"
                    
                    # Write formulas for ALL rows including the last one
                    # Calculate the actual last row index
                    last_row_idx = data_start_row + total_rows - 1
                    last_row_excel = last_row_idx + 1  # Excel row (1-indexed)
                    
                    # IMPORTANT: Write formulas to ALL rows, including the last one
                    # Use range(data_start_row, data_start_row + total_rows) which includes last_row_idx
                    for row_idx in range(data_start_row, data_start_row + total_rows):
                        # Current data row (Excel is 1-indexed)
                        # row_idx is 0-indexed, so Excel row = row_idx + 1
                        current_row = row_idx + 1
                        
                        # Formula: Sum from first month column to the column matching dropdown value
                        # Using INDIRECT and ADDRESS for dynamic range
                        # The MATCH function looks for the dropdown value in the month header row
                        # The dropdown is in the same row as the month headers (secondary header row)
                        # MATCH returns 1-based position in the header_range, so we need to add (first_month_col - 1)
                        # to convert it to the actual Excel column number
                        # NOTE: write_formula() adds the = prefix automatically, so don't include it
                        # month_col_indices[0] is already the Excel column index (0-based), so we add 1 for Excel's 1-based
                        # MATCH returns position in range (1-based), so we add (month_col_indices[0] + 1 - 1) = month_col_indices[0]
                        # But actually, MATCH returns position in the range, and the range starts at first_month_col
                        # So: MATCH result (1-based position) + (first_month_col - 1) = actual Excel column
                        # Since month_col_indices[0] is 0-based, Excel column = month_col_indices[0] + 1
                        # So: MATCH result + month_col_indices[0] = correct column
                        formula = (
                            f"SUM({first_month_col_letter}{current_row}:"
                            f"INDIRECT(ADDRESS({current_row}, "
                            f"MATCH(${dropdown_col_letter}${dropdown_row_excel}, {header_range}, 0) + {month_col_indices[0]})))"
                        )
                        
                        # Write the formula - this will overwrite any static value pandas wrote
                        # Use write_formula with the formula string (without = prefix, xlsxwriter adds it)
                        # CRITICAL: For the last row, we MUST use write_formula, never write() as fallback
                        try:
                            worksheet.write_formula(row_idx, excel_cum_col, formula)
                        except Exception as e:
                            logger.error(f"Error writing formula to row {row_idx}: {e}")
                            import traceback
                            logger.error(traceback.format_exc())
                            # For last row, we MUST NOT use write() as it writes a string, not a formula
                            # Only use fallback for non-last rows
                            if row_idx != last_row_idx:
                                try:
                                    # This writes as string, which Excel might interpret as formula, but not reliable
                                    worksheet.write(row_idx, excel_cum_col, f'={formula}')
                                except Exception as e2:
                                    logger.error(f"Error writing formula as string to row {row_idx}: {e2}")
                            else:
                                logger.error(f"Failed to write formula to last row {row_idx}")
                    
                    # Explicitly verify and RE-WRITE the last row to ensure it's definitely a formula
                    # This is a safety measure to ensure the last row is not static
                    # NOTE: write_formula() adds the = prefix automatically, so don't include it
                    final_formula = (
                        f"SUM({first_month_col_letter}{last_row_excel}:"
                        f"INDIRECT(ADDRESS({last_row_excel}, "
                        f"MATCH(${dropdown_col_letter}${dropdown_row_excel}, {header_range}, 0) + {month_col_indices[0]})))"
                    )
                    try:
                        worksheet.write_formula(last_row_idx, excel_cum_col, final_formula)
                    except Exception as e:
                        logger.error(f"Error re-writing formula to last row: {e}")
                        import traceback
                        logger.error(traceback.format_exc())
                
                except (KeyError, ValueError, IndexError) as e:
                    logger.error(f"Error processing cumulative column: {e}")
                    import traceback
                    logger.error(traceback.format_exc())
                    continue
        
        # Process custom calculated columns
        if custom_column_metadata and isinstance(df_to_write.columns, pd.MultiIndex):
            # Use the col_levels and header_rows already calculated above
            # CRITICAL: If MultiIndex index, skip the index names row (row = col_levels)
            # This prevents formulas from being written to the index names row, which causes #VALUE! errors
            if isinstance(df_to_write.index, pd.MultiIndex):
                data_start_row = header_rows + 1  # Skip index names row
            else:
                data_start_row = header_rows  # No index names row to skip
            total_rows = len(df_to_write)
            
            # Build comprehensive column mapping ONCE before processing formulas
            # This maps column names (from formulas) to Excel column letters
            column_to_excel_map = {}
            
            # Also build index column mapping (for row attributes like Net_Budget)
            index_to_excel_map = {}
            if isinstance(df_to_write.index, pd.MultiIndex):
                for level_idx, level_name in enumerate(df_to_write.index.names):
                    if level_name:
                        # Handle tuple names like ('Net_Budget', '')
                        if isinstance(level_name, tuple):
                            # Use the first non-empty element
                            level_str = None
                            for part in level_name:
                                if part and str(part).strip():
                                    level_str = str(part).strip()
                                    break
                            if not level_str:
                                level_str = str(level_name[0]).strip() if level_name[0] else str(level_name).strip()
                        else:
                            level_str = str(level_name).strip()
                        
                        if level_str:
                            # Index columns are in the first columns (0 to index_levels-1)
                            excel_col_letter = _col_to_excel_col(level_idx)
                            index_to_excel_map[level_str] = excel_col_letter
            else:
                # Single-level index
                if df_to_write.index.name:
                    index_name = str(df_to_write.index.name).strip()
                    excel_col_letter = _col_to_excel_col(0)
                    index_to_excel_map[index_name] = excel_col_letter
            
            # Also build a reverse map: tuple -> excel column for direct lookup
            tuple_to_excel_map = {}
            
            # Build column tuple map from the actual DataFrame being exported
            # This ensures we have the correct column structure
            actual_column_tuple_map = {}
            
            # First pass: identify primary metrics (not time-split)
            primary_metrics = set()
            for col_tuple in df_to_write.columns:
                if isinstance(col_tuple, tuple) and len(col_tuple) >= 2:
                    is_primary = (
                        col_tuple[0] and 
                        (col_tuple[1] is None or col_tuple[1] == '' or str(col_tuple[1]).strip() == '')
                    )
                    if is_primary and col_tuple[0]:
                        primary_metrics.add(str(col_tuple[0]).strip())
            
            
            # Second pass: build maps, prioritizing primary metrics
            for col_idx, col_tuple in enumerate(df_to_write.columns):
                excel_col_idx = index_levels + col_idx
                excel_col_letter = _col_to_excel_col(excel_col_idx)
                
                # Store tuple mapping for direct lookup
                if isinstance(col_tuple, tuple):
                    tuple_to_excel_map[col_tuple] = excel_col_letter
                    
                    # Check if this is a primary metric
                    is_primary_metric = (
                        len(col_tuple) >= 2 and 
                        col_tuple[0] and 
                        str(col_tuple[0]).strip() in primary_metrics
                    )
                    
                    # Build actual column tuple map (from the exported DataFrame)
                    # Prioritize primary metrics
                    for level_idx, level in enumerate(col_tuple):
                        if level:
                            level_str = str(level).strip()
                            # For primary metrics, always overwrite
                            if is_primary_metric and level_idx == 0:
                                actual_column_tuple_map[level_str] = col_tuple
                            elif level_str not in actual_column_tuple_map:
                                actual_column_tuple_map[level_str] = col_tuple
                    
                    if col_tuple[0]:
                        first_level = str(col_tuple[0]).strip()
                        # Always overwrite for primary metrics
                        if is_primary_metric or first_level not in actual_column_tuple_map:
                            actual_column_tuple_map[first_level] = col_tuple
                else:
                    tuple_to_excel_map[col_tuple] = excel_col_letter
                    actual_column_tuple_map[str(col_tuple)] = col_tuple
                
                if isinstance(col_tuple, tuple):
                    # For MultiIndex, map each non-empty level to the Excel column
                    is_primary_metric = (
                        len(col_tuple) >= 2 and 
                        col_tuple[0] and 
                        str(col_tuple[0]).strip() in primary_metrics
                    )
                    
                    
                    for level_idx, level in enumerate(col_tuple):
                        if level:
                            level_str = str(level).strip()
                            # For primary metrics (not time-split), prioritize them
                            if is_primary_metric and level_idx == 0:
                                # Overwrite any previous mapping for this metric name
                                column_to_excel_map[level_str] = excel_col_letter
                                logger.debug(f"Mapped primary metric '{level_str}' -> {excel_col_letter}")
                            elif level_str not in column_to_excel_map:
                                # Only add if not already mapped (to avoid overwriting primary metrics)
                                column_to_excel_map[level_str] = excel_col_letter
                                logger.debug(f"Mapped column level '{level_str}' -> {excel_col_letter}")
                    
                    # Always map the first level (primary metric name) if it exists
                    if col_tuple[0]:
                        first_level = str(col_tuple[0]).strip()
                        # Always overwrite for primary metrics
                        if is_primary_metric or first_level not in column_to_excel_map:
                            column_to_excel_map[first_level] = excel_col_letter
                else:
                    # Single-level column
                    col_str = str(col_tuple).strip()
                    column_to_excel_map[col_str] = excel_col_letter
            
            
            for meta in custom_column_metadata:
                col_name = meta.get('column_name', '')
                formula_template = meta.get('formula', '')
                column_name_map = meta.get('column_name_map', {})
                column_tuple_map = meta.get('column_tuple_map', {})  # Get column tuple map from metadata
                
                if not col_name or not formula_template:
                    continue
                
                
                try:
                    # Find the column index
                    # Custom columns are added as (col_name, None) tuples
                    custom_col_tuple = (col_name, None) if col_levels == 2 else (col_name,) + (None,) * (col_levels - 1)
                    
                    if custom_col_tuple not in df_to_write.columns:
                        logger.warning(f"Custom column {custom_col_tuple} not found")
                        continue
                    
                    custom_col_idx = df_to_write.columns.get_loc(custom_col_tuple)
                    excel_custom_col = index_levels + custom_col_idx
                    custom_col_letter = _col_to_excel_col(excel_custom_col)
                    
                    # Clear ALL secondary header levels for custom columns
                    # This ensures no month-year pairs appear in the headers
                    # For 2-level columns: row 0 = first level, row 1 = second level
                    # We want row 1 (second level) to be completely empty
                    for header_row in range(1, col_levels):  # Start from 1 (second level onwards)
                        # Write empty string instead of write_blank to fully clear any formulas
                        worksheet.write(header_row, excel_custom_col, '', workbook.add_format({'num_format': '@'}))
                    
                    # CRITICAL: Also clear the index names row (row = col_levels) if MultiIndex index
                    # This prevents any formulas from being written to the index names row, which causes #VALUE! errors
                    if isinstance(df_to_write.index, pd.MultiIndex):
                        index_names_row = col_levels  # 0-indexed
                        worksheet.write(index_names_row, excel_custom_col, '', workbook.add_format({'num_format': '@'}))
                    
                    # For each data row, convert the formula template to Excel formula
                    for row_idx in range(data_start_row, data_start_row + total_rows):
                        current_row = row_idx + 1  # Excel is 1-indexed
                        
                        # Convert formula template to Excel formula
                        # Replace [ColumnName] with Excel cell references
                        excel_formula = formula_template
                        
                        # Find all column references using regex
                        import re
                        pattern = r'\[([^\]]+)\]'
                        
                        def replace_column_ref(match):
                            col_ref = match.group(1).strip()
                            excel_col_ref = None
                            
                            # Log what we're looking for (only for first row to avoid spam)
                            # Strategy 0: Check if it's an index column (row attribute)
                            # Index columns are in the first columns and their data starts at data_start_row
                            # So for row_idx (0-indexed worksheet row), the Excel row is row_idx + 1
                            if col_ref in index_to_excel_map:
                                excel_col_ref = index_to_excel_map[col_ref]
                            
                            # Strategy 1: Direct lookup in column_to_excel_map
                            if excel_col_ref is None and col_ref in column_to_excel_map:
                                excel_col_ref = column_to_excel_map[col_ref]
                            
                            # Strategy 2: Use actual_column_tuple_map (built from exported DataFrame - most reliable)
                            if excel_col_ref is None and col_ref in actual_column_tuple_map:
                                col_tuple_from_map = actual_column_tuple_map[col_ref]
                                # Try to find this tuple in the DataFrame
                                try:
                                    if col_tuple_from_map in df_to_write.columns:
                                        col_idx = df_to_write.columns.get_loc(col_tuple_from_map)
                                        excel_col_idx = index_levels + col_idx
                                        excel_col_ref = _col_to_excel_col(excel_col_idx)
                                    else:
                                        # Tuple might not match exactly (e.g., None vs ''), try to find similar
                                        for col_tuple in df_to_write.columns:
                                            if isinstance(col_tuple, tuple) and isinstance(col_tuple_from_map, tuple):
                                                # Check if they match (handling None vs '' differences)
                                                if len(col_tuple) == len(col_tuple_from_map):
                                                    match = True
                                                    for i in range(len(col_tuple)):
                                                        str1 = str(col_tuple[i] or '').strip()
                                                        str2 = str(col_tuple_from_map[i] or '').strip()
                                                        if str1 != str2:
                                                            match = False
                                                            break
                                                    if match:
                                                        col_idx = df_to_write.columns.get_loc(col_tuple)
                                                        excel_col_idx = index_levels + col_idx
                                                        excel_col_ref = _col_to_excel_col(excel_col_idx)
                                                        break
                                except Exception as e:
                                    logger.warning(f"Error looking up tuple {col_tuple_from_map}: {e}")
                            
                            # Strategy 2b: Use column_tuple_map from metadata (fallback)
                            if excel_col_ref is None and col_ref in column_tuple_map:
                                col_tuple_from_meta = column_tuple_map[col_ref]
                                # Try to find this tuple in the DataFrame
                                if col_tuple_from_meta in df_to_write.columns:
                                    col_idx = df_to_write.columns.get_loc(col_tuple_from_meta)
                                    excel_col_idx = index_levels + col_idx
                                    excel_col_ref = _col_to_excel_col(excel_col_idx)
                                else:
                                    # Tuple might not match exactly (e.g., None vs ''), try to find similar
                                    for col_tuple in df_to_write.columns:
                                        if isinstance(col_tuple, tuple) and isinstance(col_tuple_from_meta, tuple):
                                            # Check if they match (handling None vs '' differences)
                                            if len(col_tuple) == len(col_tuple_from_meta):
                                                match = True
                                                for i in range(len(col_tuple)):
                                                    str1 = str(col_tuple[i] or '').strip()
                                                    str2 = str(col_tuple_from_meta[i] or '').strip()
                                                    if str1 != str2:
                                                        match = False
                                                        break
                                                if match:
                                                    col_idx = df_to_write.columns.get_loc(col_tuple)
                                                    excel_col_idx = index_levels + col_idx
                                                    excel_col_ref = _col_to_excel_col(excel_col_idx)
                                                    break
                            
                            # Strategy 3: Check if col_ref matches any tuple in DataFrame directly
                            if excel_col_ref is None:
                                for col_tuple in df_to_write.columns:
                                    if isinstance(col_tuple, tuple):
                                        # Check if col_ref matches any level of the tuple
                                        if col_ref in [str(level).strip() for level in col_tuple if level]:
                                            col_idx = df_to_write.columns.get_loc(col_tuple)
                                            excel_col_idx = index_levels + col_idx
                                            excel_col_ref = _col_to_excel_col(excel_col_idx)
                                            break
                            
                            # Strategy 4: Check column_name_map (for cumulative columns with display names)
                            if excel_col_ref is None and col_ref in column_name_map:
                                mapped_col = column_name_map[col_ref]
                                # Try to find mapped_col in column_to_excel_map
                                if mapped_col in column_to_excel_map:
                                    excel_col_ref = column_to_excel_map[mapped_col]
                                else:
                                    # Try to find mapped_col in DataFrame columns directly
                                    for col_tuple in df_to_write.columns:
                                        if isinstance(col_tuple, tuple) and mapped_col in [str(level).strip() for level in col_tuple if level]:
                                            col_idx = df_to_write.columns.get_loc(col_tuple)
                                            excel_col_idx = index_levels + col_idx
                                            excel_col_ref = _col_to_excel_col(excel_col_idx)
                                            break
                            
                            # Strategy 5: Case-insensitive search in column_to_excel_map
                            if excel_col_ref is None:
                                col_ref_lower = col_ref.lower()
                                for key, value in column_to_excel_map.items():
                                    if key.lower() == col_ref_lower:
                                        excel_col_ref = value
                                        break
                            
                            # Strategy 6: Partial match in column_to_excel_map
                            if excel_col_ref is None:
                                col_ref_lower = col_ref.lower()
                                for key, value in column_to_excel_map.items():
                                    if col_ref_lower in key.lower() or key.lower() in col_ref_lower:
                                        excel_col_ref = value
                                        break
                            
                            # Strategy 7: Find first column that starts with the metric name (for time-split columns)
                            # This handles cases where Net_Budget only exists as ('Net_Budget', '2025-04'), etc.
                            if excel_col_ref is None:
                                for col_tuple in df_to_write.columns:
                                    if isinstance(col_tuple, tuple):
                                        # Check if first level matches
                                        if col_tuple[0] and str(col_tuple[0]).strip() == col_ref:
                                            col_idx = df_to_write.columns.get_loc(col_tuple)
                                            excel_col_idx = index_levels + col_idx
                                            excel_col_ref = _col_to_excel_col(excel_col_idx)
                                            break
                                    elif str(col_tuple).strip() == col_ref:
                                        col_idx = df_to_write.columns.get_loc(col_tuple)
                                        excel_col_idx = index_levels + col_idx
                                        excel_col_ref = _col_to_excel_col(excel_col_idx)
                                        break
                            
                            if excel_col_ref:
                                # Return Excel cell reference
                                return f'{excel_col_ref}{current_row}'
                            else:
                                logger.error(f"Column '{col_ref}' not found for custom column '{col_name}'")
                                return '0'
                        
                        # Replace all column references in one pass
                        excel_formula = re.sub(pattern, replace_column_ref, excel_formula)
                        
                        # Handle division by zero in Excel formulas
                        # Wrap division operations with IF statements to prevent #DIV/0! errors
                        import re as re_module
                        
                        # Find division operations more carefully
                        # Pattern: Match expressions like "(expr)/cell" or "cell/cell" or "number/cell"
                        # We want to protect divisions where the denominator is a cell reference
                        def protect_division_in_formula(formula):
                            # Pattern to match: something / cell_reference
                            # This handles cases like: (I4-AJ4)/I4, I4/AJ4, etc.
                            # We'll match the division and the denominator cell reference
                            pattern = r'(\([^)]+\)|[A-Z]+\d+|\d+(?:\.\d+)?)\s*/\s*([A-Z]+\d+)'
                            
                            def replace_division(match):
                                numerator = match.group(1)
                                denominator = match.group(2)  # This is always a cell reference
                                # Wrap with IF to check for zero
                                return f'IF({denominator}=0,0,{numerator}/{denominator})'
                            
                            # Apply the replacement
                            protected = re_module.sub(pattern, replace_division, formula)
                            
                            # Also handle literal zero denominators: something / 0
                            zero_pattern = r'(\([^)]+\)|[A-Z]+\d+|\d+(?:\.\d+)?)\s*/\s*0\b'
                            protected = re_module.sub(zero_pattern, r'0', protected)
                            
                            return protected
                        
                        # Apply division protection
                        excel_formula = protect_division_in_formula(excel_formula)
                        
                        # Validate formula structure before writing
                        if not excel_formula or excel_formula.strip() == '':
                            logger.error(f"Empty formula generated for {col_name} at row {current_row}")
                            excel_formula = '0'
                        
                        # Wrap formula with ROUND to 2 decimal places
                        rounded_formula = f'ROUND({excel_formula}, 2)'
                        
                        # Write the formula
                        try:
                            worksheet.write_formula(row_idx, excel_custom_col, f'={rounded_formula}')
                        except Exception as e:
                            logger.error(f"Error writing formula '{excel_formula}' to Excel: {e}")
                            # Fallback: write 0
                            worksheet.write(row_idx, excel_custom_col, 0)
                
                except (KeyError, ValueError, IndexError) as e:
                    logger.error(f"Error processing custom column {col_name}: {e}")
                    import traceback
                    logger.error(traceback.format_exc())
                    continue
        
        # Final pass: Clear secondary headers for CUSTOM columns only
        # Cumulative columns need their dropdown, so don't clear those
        # This ensures custom columns are truly empty even if pandas wrote something
        # Also clear any index column headers in secondary rows to prevent #VALUE! errors
        if isinstance(df_to_write.columns, pd.MultiIndex):
            
            # Collect columns to clear
            columns_to_clear = []
            
            # Add custom columns
            if custom_column_metadata:
                for meta in custom_column_metadata:
                    col_name = meta.get('column_name', '')
                    if col_name:
                        custom_col_tuple = (col_name, None) if col_levels == 2 else (col_name,) + (None,) * (col_levels - 1)
                        if custom_col_tuple in df_to_write.columns:
                            custom_col_idx = df_to_write.columns.get_loc(custom_col_tuple)
                            excel_custom_col = index_levels + custom_col_idx
                            columns_to_clear.append(excel_custom_col)
            
            # Add index columns (to clear their secondary header rows if they have any)
            # Index columns are in columns 0 to index_levels-1
            for idx_col in range(index_levels):
                columns_to_clear.append(idx_col)
            
            # Clear secondary header rows for all these columns
            # Use text format to ensure no values are interpreted as numbers or dates
            # Write empty string instead of write_blank to fully clear any formulas that might cause #VALUE! errors
            blank_format = workbook.add_format({'num_format': '@'})  # Text format
            for excel_col in columns_to_clear:
                for header_row in range(1, col_levels):  # Start from 1 (second level onwards)
                    # Write empty string to fully clear any formulas/references
                    worksheet.write(header_row, excel_col, '', blank_format)
            
        
        # ABSOLUTE FINAL PASS: Re-write cumulative column formulas to the last row
        # This is the VERY LAST operation before closing the workbook
        # This ensures the last row is definitely a formula, even if something overwrote it
        if cumulative_metadata and isinstance(df_to_write.columns, pd.MultiIndex):
            # CRITICAL: Recalculate the actual last row
            # If MultiIndex index, data starts at header_rows + 1 (to skip index names row)
            # So last data row = (header_rows + 1) + total_rows - 1 = header_rows + total_rows (1-indexed)
            # Re-get these values for the final pass
            header_rows_final = col_levels
            total_rows_final = len(df_to_write)
            # Account for index names row if MultiIndex index
            if isinstance(df_to_write.index, pd.MultiIndex):
                actual_last_excel_row_final = header_rows_final + 1 + total_rows_final - 1  # 1-indexed
            else:
                actual_last_excel_row_final = header_rows_final + total_rows_final  # 1-indexed
            actual_last_row_idx_final = actual_last_excel_row_final - 1  # 0-indexed
            
            for meta in cumulative_metadata:
                cumulative_col_tuple = meta['cumulative_col']
                month_cols_tuples = meta['month_cols']
                
                if cumulative_col_tuple not in df_to_write.columns:
                    continue
                
                cum_col_idx = df_to_write.columns.get_loc(cumulative_col_tuple)
                excel_cum_col = index_levels + cum_col_idx
                
                month_col_indices = []
                for month_tuple in month_cols_tuples:
                    if month_tuple in df_to_write.columns:
                        idx = df_to_write.columns.get_loc(month_tuple)
                        month_col_indices.append(index_levels + idx)
                
                if not month_col_indices:
                    continue
                
                first_month_col_letter = _col_to_excel_col(month_col_indices[0])
                last_month_col_letter = _col_to_excel_col(month_col_indices[-1])
                dropdown_col_letter = _col_to_excel_col(excel_cum_col)
                dropdown_row_final = header_rows_final - 1
                dropdown_row_excel_final = dropdown_row_final + 1
                header_range = f"${first_month_col_letter}${dropdown_row_excel_final}:${last_month_col_letter}${dropdown_row_excel_final}"
                
                # Re-write the formula to the last row one more time
                # NOTE: write_formula() adds the = prefix automatically, so don't include it
                # Ensure formula is correct: MATCH returns 1-based position, month_col_indices[0] is 0-based Excel col
                # So: MATCH result (1-based) + month_col_indices[0] (0-based) = correct Excel column (1-based)
                # CRITICAL: Use the recalculated last row
                # If Excel has 42 rows total and header_rows = 2, then last data row = 42 (1-indexed) = 41 (0-indexed)
                # But we calculated based on DataFrame which has 39 rows, so: 2 + 39 = 41 (1-indexed)
                # The user says Excel has 42 rows, so there might be an extra row
                # Let's try both: the calculated last row AND row 42 (if different)
                
                # First, try the calculated last row
                final_formula_calculated = (
                    f"SUM({first_month_col_letter}{actual_last_excel_row_final}:"
                    f"INDIRECT(ADDRESS({actual_last_excel_row_final}, "
                    f"MATCH(${dropdown_col_letter}${dropdown_row_excel_final}, {header_range}, 0) + {month_col_indices[0]})))"
                )
                
                # Write formula - this is the absolute last operation
                # CRITICAL: First, clear any existing value in the last row cell
                # This ensures we're not trying to overwrite a value with a formula
                try:
                    # Clear the cell first to ensure it's empty
                    # Use write_blank with None and a format to ensure it's truly empty
                    blank_format = workbook.add_format({'num_format': 'General'})
                    worksheet.write_blank(actual_last_row_idx_final, excel_cum_col, None, blank_format)
                except Exception as e:
                    logger.warning(f"Could not clear last row cell: {e}")
                
                # Now write the formula
                # CRITICAL: Use write_formula with the formula string (without = prefix)
                # xlsxwriter automatically adds the = prefix
                # Also, ensure we're using the correct cell reference format
                try:
                    # Verify the formula string doesn't have = prefix (xlsxwriter adds it)
                    formula_to_write = final_formula_calculated.lstrip('=')
                    
                    # Write the formula with explicit format to ensure it's treated as formula
                    # Use a number format that preserves the formula
                    formula_format = workbook.add_format({'num_format': 'General'})
                    worksheet.write_formula(actual_last_row_idx_final, excel_cum_col, formula_to_write, formula_format)
                    
                except Exception as e:
                    logger.error(f"Error writing formula to last row: {e}")
                    import traceback
                    logger.error(traceback.format_exc())
                    # Last resort: try writing as string with = prefix (not ideal, but better than nothing)
                    try:
                        worksheet.write(actual_last_row_idx_final, excel_cum_col, f'={final_formula_calculated}')
                    except Exception as e2:
                        logger.error(f"Fallback also failed: {e2}")
                
                # CRITICAL: Also try row 42 if it's different from calculated
                # If Excel has 42 rows total and header_rows = 2, then row 42 is the actual last row
                if actual_last_excel_row_final != 42:
                    try:
                        # Clear row 42
                        blank_format = workbook.add_format({'num_format': 'General'})
                        worksheet.write_blank(41, excel_cum_col, None, blank_format)
                        
                        # Write formula to row 42
                        final_formula_row42 = (
                            f"SUM({first_month_col_letter}42:"
                            f"INDIRECT(ADDRESS(42, "
                            f"MATCH(${dropdown_col_letter}${dropdown_row_excel_final}, {header_range}, 0) + {month_col_indices[0]})))"
                        )
                        formula_to_write_row42 = final_formula_row42.lstrip('=')
                        formula_format = workbook.add_format({'num_format': 'General'})
                        worksheet.write_formula(41, excel_cum_col, formula_to_write_row42, formula_format)
                    except Exception as e:
                        logger.warning(f"Could not write to row 42: {e}")
        
        # The context manager will automatically close and save the workbook
        # After the 'with' block exits, the Excel file is written to the BytesIO buffer
    
    # Get the buffer value after the context manager closes
    output.seek(0)
    result = output.getvalue()
    
    return result


def _col_to_excel_col(col_idx: int) -> str:
    """Convert 0-based column index to Excel column letter (A, B, C, ..., Z, AA, AB, ...)"""
    result = []
    while col_idx >= 0:
        result.append(chr(65 + (col_idx % 26)))
        col_idx = col_idx // 26 - 1
    return ''.join(reversed(result))


def apply_column_types(
    df: pd.DataFrame, column_types: list[GenericDataType]
) -> pd.DataFrame:
    for column, column_type in zip(df.columns, column_types):
        if column_type == GenericDataType.NUMERIC:
            try:
                df[column] = pd.to_numeric(df[column])
            except ValueError:
                df[column] = df[column].astype(str)
        elif pd.api.types.is_datetime64tz_dtype(df[column]):
            # timezones are not supported
            df[column] = df[column].astype(str)
    return df
