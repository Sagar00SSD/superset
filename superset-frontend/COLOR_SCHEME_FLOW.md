# Color scheme flow (for debugging)

## Explore (Edit Chart)

1. **ColorSchemeControl** (Explore control panel)
   - User selects e.g. "Anudip Theme" → `handleOnChange(value)` runs
   - Calls `onChange(value)` → Control's `setControlValue('color_scheme', value, [])`
   - Redux: `SET_FIELD_VALUE` with `controlName: 'color_scheme', value: 'Anudip Theme'`

2. **exploreReducer** (explore/reducers/exploreReducer.js)
   - `new_form_data = { ...state.form_data, color_scheme: value }`
   - Returns `form_data: new_form_data`, `triggerRender: true`, updated `controls`

3. **ExploreViewContainer** (connected)
   - `mapStateToProps`: `form_data = getFormDataFromControls(controls)` → includes `color_scheme`
   - Passes `form_data` to children as `formData`

4. **ExploreChartPanel** → **ChartContainer** → **Chart** → **ChartRenderer**
   - `formData` prop flows down unchanged

5. **ChartRenderer** (components/Chart/ChartRenderer.jsx)
   - `formData` = props from parent (Explore or Dashboard)
   - `baseFormData` = `formData` when not stale, else `latestQueryFormData`
   - `currentFormData` = { ...baseFormData, color_scheme: formData.color_scheme ?? baseFormData.color_scheme }
   - Passes `formData={currentFormData}` to **SuperChart**

6. **Core** (ChartProps)
   - Receives `formData` (currentFormData)
   - `rawFormData = formData`, `this.formData = convertKeysToCamelCase(formData)`
   - Plugin receives `chartProps.formData` (camelCase) and `chartProps.rawFormData` (snake_case)

7. **Plugin** (e.g. Timeseries transformProps.ts)
   - `effectiveColorScheme = rawFormData?.color_scheme ?? formData.colorScheme ?? default`
   - `colorScale = CategoricalColorNamespace.getScale(effectiveColorScheme)`
   - Series colors from `colorScale(name, sliceId)`

---

## Dashboard

1. **Color scheme control on dashboard**
   - Rendered in chart context; `setControlValue` = **ChartHolder**'s `handleExtraControl`
   - `handleExtraControl(name, value)`: `setExtraControls(prev => ({ ...prev, [name]: value }))`, `dispatch(setChartFormDataOverride(chartId, name, value))`, if name === 'color_scheme' then `dispatch(updateDashboardLabelsColor(sliceIds))`

2. **Dashboard Chart container** (dashboard/containers/Chart.jsx)
   - `effectiveExtraControls = { ...chartFormDataOverrides[id], ...extraControls }`
   - `formData = getFormDataWithExtraFilters({ ..., extraControls: effectiveExtraControls })`

3. **getFormDataWithExtraFilters** (dashboard/util/charts/getFormDataWithExtraFilters.ts)
   - `overrideColorScheme = extraControls?.color_scheme` (if string)
   - `appliedColorScheme = overrideColorScheme || ownColorScheme || colorScheme`
   - `formData = { ...chart.form_data, ..., color_scheme: appliedColorScheme, ...extraControls }`

4. Same as Explore from step 5: **ChartRenderer** → **SuperChart** → **Plugin**
   - Chart also gets `updateDashboardLabelsColor` so the labels color map is refreshed with the new scheme.

---

## Debugging

Temporary `[ColorScheme]` console logs were used to verify the flow and have been removed. If needed, add logs at: ColorSchemeControl.handleOnChange, ChartRenderer (currentFormData), getFormDataWithExtraFilters, ChartHolder.handleExtraControl, and plugin transformProps (e.g. Pie/Timeseries).
