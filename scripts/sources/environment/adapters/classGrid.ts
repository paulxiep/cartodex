// The classified-raster hand-off between a raster reader and the polygon factory (build-time). A
// classification (each cell is one class, e.g. a climate zone) is a different thing from the scalar
// `ScalarGrid` the contour bands consume, and is registered differently:
//   - ScalarGrid samples sit ON lattice nodes (a value at lon_i, lat_j), and contours interpolate
//     between them.
//   - A ClassGrid cell IS an area: cell (row, col) covers the square whose north-west corner is
//     (west + col / cellsPerDegree, north - row / cellsPerDegree). Nothing is interpolated; a class
//     boundary runs exactly along the lattice lines between cells of different codes.
// Corner coordinates are computed from integers (`index / cellsPerDegree`), never accumulated, so
// two cells that share a corner always produce the same coordinate.

export interface ClassGrid {
  /** cells per row (longitude), west to east */
  width: number
  /** rows (latitude), north to south */
  height: number
  /** cells per degree on both axes (square cells), e.g. 2 for a 0.5 degree grid */
  cellsPerDegree: number
  /** longitude of the west edge of column 0, degrees */
  west: number
  /** latitude of the north edge of row 0, degrees */
  north: number
  /** class code per cell, row-major from the north-west corner; 0 = no class (ocean / no data) */
  codes: Uint8Array
}

/** The code of cell (row, col); callers keep indexes in range. */
export function codeAt(grid: ClassGrid, row: number, col: number): number {
  return grid.codes[row * grid.width + col]!
}

/** Longitude of the lattice line `col` cells east of the grid's west edge. */
export function lonAt(grid: ClassGrid, col: number): number {
  return grid.west + col / grid.cellsPerDegree
}

/** Latitude of the lattice line `row` cells south of the grid's north edge. */
export function latAt(grid: ClassGrid, row: number): number {
  return grid.north - row / grid.cellsPerDegree
}
