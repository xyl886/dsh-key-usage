/**
 * 锚定浮层：贴在触发元素旁边弹出（点外部 / ESC 关闭），窄屏自动变成底部抽屉。
 *
 * 不用居中模态：额度页点卡片只是看一个通道的单价与成本，用整屏遮罩既打断视线，
 * 也把「这一屏其它卡片」的信息挡掉。定位靠触发元素的外接矩形，空间不够时向上翻。
 * 渲染在原地（`position: fixed`），不引 react-dom 的 portal —— 宿主只注入了 react。
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AnchorRect } from '../../core/types.ts'
import styles from '../../styles/popover.module.css'

const EDGE_GAP = 8

export function Popover(props: {
  anchor: AnchorRect
  ariaLabel: string
  onClose: () => void
  children: ReactNode
}): ReactNode {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)

  // 定位：默认贴在下沿；下方放不下且上方空间更大时翻到上方；左右夹在视口内
  useLayoutEffect(() => {
    const place = (): void => {
      const panel = panelRef.current
      if (panel === null) return
      const width = panel.offsetWidth
      const height = panel.offsetHeight
      const viewportWidth = window.innerWidth
      const viewportHeight = window.innerHeight
      const left = Math.min(
        Math.max(EDGE_GAP, props.anchor.left),
        Math.max(EDGE_GAP, viewportWidth - width - EDGE_GAP),
      )
      const below = props.anchor.bottom + EDGE_GAP
      const above = props.anchor.top - EDGE_GAP - height
      const fitsBelow = below + height <= viewportHeight - EDGE_GAP
      const top = fitsBelow || above < EDGE_GAP
        ? Math.min(below, Math.max(EDGE_GAP, viewportHeight - height - EDGE_GAP))
        : above
      setPosition({ top, left })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [props.anchor])

  // 关闭：点面板外部 / Esc；面板内的点击不穿透
  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const panel = panelRef.current
      if (panel !== null && event.target instanceof Node && panel.contains(event.target)) return
      props.onClose()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') props.onClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [props.onClose])

  return (
    <div
      ref={panelRef}
      className={styles.panel}
      role="dialog"
      aria-label={props.ariaLabel}
      tabIndex={-1}
      style={position === null
        ? { visibility: 'hidden' }
        : ({ '--popover-top': position.top + 'px', '--popover-left': position.left + 'px' } as CSSProperties)}
    >
      {props.children}
    </div>
  )
}
