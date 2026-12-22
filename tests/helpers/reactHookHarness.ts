import type {
  DependencyList,
  Dispatch,
  EffectCallback,
  MutableRefObject,
  SetStateAction
} from 'react'

/** Runs the real hook callbacks with persistent state and React-style dependency/cleanup semantics. */
export class ReactHookHarness {
  private values: unknown[] = []
  private effects = new Map<number, { deps?: DependencyList; cleanup?: () => void }>()
  private pending: Array<() => void> = []
  private cursor = 0
  private dirty = false

  useState<T>(initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
    const index = this.cursor++
    if (!(index in this.values))
      this.values[index] = typeof initial === 'function' ? (initial as () => T)() : initial
    return [
      this.values[index] as T,
      (next) => {
        const previous = this.values[index] as T
        const value = typeof next === 'function' ? (next as (old: T) => T)(previous) : next
        if (!Object.is(previous, value)) {
          this.values[index] = value
          this.dirty = true
        }
      }
    ]
  }

  useRef<T>(initial: T): MutableRefObject<T> {
    const index = this.cursor++
    if (!(index in this.values)) this.values[index] = { current: initial }
    return this.values[index] as MutableRefObject<T>
  }

  useReducer<State, Action>(
    reducer: (state: State, action: Action) => State,
    initial: State
  ): [State, Dispatch<Action>] {
    const [state, setState] = this.useState(initial)
    const dispatch = this.useRef<Dispatch<Action>>((action) =>
      setState((previous) => reducer(previous, action))
    )
    return [state, dispatch.current]
  }

  useCallback<Callback extends (...args: never[]) => unknown>(
    callback: Callback,
    deps: DependencyList
  ): Callback {
    const cached = this.useRef({ callback, deps })
    if (
      deps.length !== cached.current.deps.length ||
      deps.some((value, index) => !Object.is(value, cached.current.deps[index]))
    ) {
      cached.current = { callback, deps }
    }
    return cached.current.callback
  }

  useEffect(effect: EffectCallback, deps?: DependencyList): void {
    const index = this.cursor++
    const previous = this.effects.get(index)
    if (
      previous &&
      deps &&
      previous.deps &&
      deps.length === previous.deps.length &&
      deps.every((value, i) => Object.is(value, previous.deps![i]))
    )
      return
    this.pending.push(() => {
      previous?.cleanup?.()
      const cleanup = effect()
      this.effects.set(index, { deps: deps ? [...deps] : undefined, cleanup: cleanup || undefined })
    })
  }

  render<T>(component: () => T): T {
    for (let attempt = 0; attempt < 20; attempt++) {
      this.dirty = false
      this.cursor = 0
      const result = component()
      const effects = this.pending.splice(0)
      effects.forEach((effect) => effect())
      if (!this.dirty) return result
    }
    throw new Error('Hook render did not settle')
  }

  async flush<T>(component: () => T): Promise<T> {
    let result = this.render(component)
    for (let i = 0; i < 8; i++) {
      await Promise.resolve()
      result = this.render(component)
    }
    return result
  }

  unmount(): void {
    for (const effect of this.effects.values()) effect.cleanup?.()
    this.effects.clear()
  }
}
