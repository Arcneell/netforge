export type InspectorMode = 'graph' | 'list'

/**
 * Where the inspector sits. Over the canvas it floats, since the graph is
 * pannable and a reserved column would waste a fifth of the screen. Next to
 * the list view it is a reserved column instead: the tables run edge to edge
 * and a floating panel would cover their right-hand columns, including the
 * edit and delete buttons.
 */
export function inspectorLayoutClass(mode: InspectorMode): string {
  return mode === 'graph'
    ? 'absolute top-3 end-3 z-10 w-[22rem] max-w-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] overflow-y-auto bg-surface/95 backdrop-blur-sm'
    : 'flex-shrink-0 w-[22rem] max-w-[40%] m-3 ms-0 self-start max-h-[calc(100%-1.5rem)] overflow-y-auto'
}
