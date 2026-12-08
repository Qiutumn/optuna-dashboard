import { Fragment } from "react"

/**
 * A long identifier-style name (`resnet50_imagenet_lr_sweep`) that wraps at `_ - / . :` and
 * spaces instead of mid-word; `<wbr>` adds break points without changing copied text.
 */
export function BreakableName({ name }: { name: string }) {
  const parts = name.split(/(?<=[_\-/.:])/)
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {p}
        </Fragment>
      ))}
    </>
  )
}
