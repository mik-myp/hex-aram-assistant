import React, { type ReactNode } from 'react'

export interface TreeProps {
  children?: ReactNode
  className?: string
  title?: string
  alt?: string
  value?: unknown
  style?: React.CSSProperties
  disabled?: boolean
  role?: string
  onClick?: (event: React.MouseEvent<HTMLElement>) => unknown
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => unknown
  onMouseEnter?: () => unknown
  onMouseLeave?: () => unknown
  [key: string]: unknown
}

export function treeElements(tree: ReactNode): React.ReactElement<TreeProps>[] {
  return React.Children.toArray(tree).flatMap((node) =>
    React.isValidElement<TreeProps>(node) ? [node, ...treeElements(node.props.children)] : []
  )
}

export function treeText(tree: ReactNode): string {
  return React.Children.toArray(tree)
    .map((node) =>
      React.isValidElement<TreeProps>(node)
        ? treeText(node.props.children)
        : typeof node === 'string' || typeof node === 'number'
          ? String(node)
          : ''
    )
    .join('')
}

export function findTreeElement(
  tree: ReactNode,
  predicate: (node: React.ReactElement<TreeProps>) => boolean
) {
  const found = treeElements(tree).find(predicate)
  if (!found) throw new Error('Expected element missing from React tree')
  return found
}

export function clickText(tree: ReactNode, label: string): unknown {
  const elements = treeElements(tree)
  const clickable = elements.find(
    (node) => Boolean(node.props.onClick) && treeText(node.props.children) === label
  )
  if (clickable) return clickable.props.onClick?.({} as React.MouseEvent<HTMLElement>)

  for (const container of elements) {
    if (typeof container.props.onValueChange !== 'function') continue
    const item = treeElements(container.props.children).find(
      (child) =>
        child.props.value !== undefined && treeText(child.props.children).trim() === label.trim()
    )
    if (!item) continue
    const onValueChange = container.props.onValueChange as (next: unknown) => unknown
    return Array.isArray(container.props.value)
      ? onValueChange([item.props.value])
      : onValueChange(item.props.value)
  }
  throw new Error(`Expected clickable element "${label}" missing from React tree`)
}

export function changeQuery(tree: ReactNode, value: string): void {
  findTreeElement(
    tree,
    (node) =>
      node.type === 'input' ||
      (typeof node.type === 'function' && (node.type as { name?: string }).name === 'Input')
  ).props.onChange?.({
    target: { value }
  } as unknown as React.ChangeEvent<HTMLInputElement>)
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
