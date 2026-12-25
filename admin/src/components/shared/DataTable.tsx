import { useState } from 'react'
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState
} from '@tanstack/react-table'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious
} from '@/components/ui/pagination'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

interface DataTableProps<TData> {
  data: TData[]
  columns: ColumnDef<TData>[]
  initialSorting?: SortingState
  pageSize?: number
  maxHeightClass?: string
  isLoading?: boolean
  isFetching?: boolean
  emptyTitle?: string
  emptyDescription?: string
  selectedRowPredicate?: (row: TData) => boolean
  onRowClick?: (row: TData) => void
}

export function DataTable<TData>({
  data,
  columns,
  initialSorting = [],
  pageSize,
  maxHeightClass = 'max-h-[56vh]',
  isLoading = false,
  isFetching = false,
  emptyTitle = '暂无数据',
  emptyDescription = '当前筛选条件下没有记录',
  selectedRowPredicate,
  onRowClick
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting)

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    ...(pageSize ? { getPaginationRowModel: getPaginationRowModel() } : {}),
    ...(pageSize ? { initialState: { pagination: { pageSize } } } : {})
  })

  if (isLoading) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton key={idx} className="h-11 w-full rounded-md" />
        ))}
      </div>
    )
  }

  const rows = table.getRowModel().rows
  if (rows.length === 0) {
    return (
      <Empty className="border-none py-10">
        <EmptyHeader>
          <EmptyTitle>{emptyTitle}</EmptyTitle>
          <EmptyDescription>{emptyDescription}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div
        className={cn(
          'hex-scroll relative overflow-auto rounded-lg border border-border/80 transition-opacity',
          isFetching && 'opacity-75',
          maxHeightClass
        )}
      >
        {isFetching ? (
          <div className="pointer-events-none sticky top-11 right-3 z-20 flex justify-end px-3 pt-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-popover/95 px-2.5 py-0.5 text-[11px] text-primary shadow-md">
              <Spinner />
              正在更新列表...
            </span>
          </div>
        ) : null}
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-secondary/95 backdrop-blur-sm">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const isSelected = selectedRowPredicate ? selectedRowPredicate(row.original) : false
              return (
                <TableRow
                  key={row.id}
                  data-state={isSelected ? 'selected' : undefined}
                  className={cn(onRowClick && 'cursor-pointer')}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {pageSize && table.getPageCount() > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            共 {data.length} 条记录 · 第 {table.getState().pagination.pageIndex + 1} /{' '}
            {table.getPageCount()} 页
          </span>
          <Pagination className="mx-0 w-auto justify-end">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  text="上一页"
                  href="#prev"
                  onClick={(e) => {
                    e.preventDefault()
                    if (table.getCanPreviousPage()) table.previousPage()
                  }}
                  aria-disabled={!table.getCanPreviousPage()}
                  className={cn(!table.getCanPreviousPage() && 'pointer-events-none opacity-45')}
                />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  text="下一页"
                  href="#next"
                  onClick={(e) => {
                    e.preventDefault()
                    if (table.getCanNextPage()) table.nextPage()
                  }}
                  aria-disabled={!table.getCanNextPage()}
                  className={cn(!table.getCanNextPage() && 'pointer-events-none opacity-45')}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      ) : null}
    </div>
  )
}
