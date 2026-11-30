export const formatDate = (date: Date): string => {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }
  return new Intl.DateTimeFormat("ja-JP", options).format(date)
}

export const formatRelativeTime = (date: Date, now: Date = new Date()) => {
  const diffSec = Math.round((now.getTime() - date.getTime()) / 1000)
  if (Number.isNaN(diffSec)) {
    return "-"
  }
  if (diffSec < 45) return "just now"
  const minutes = Math.round(diffSec / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return date.toLocaleDateString()
}

export const formatDuration = (ms: number): string => {
  if (!Number.isFinite(ms) || ms < 0) {
    return "-"
  }
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`
  const min = sec / 60
  if (min < 60) return `${Math.floor(min)}m ${Math.round(sec % 60)}s`
  const h = min / 60
  if (h < 48) return `${Math.floor(h)}h ${Math.round(min % 60)}m`
  return `${Math.floor(h / 24)}d ${Math.round(h % 24)}h`
}
