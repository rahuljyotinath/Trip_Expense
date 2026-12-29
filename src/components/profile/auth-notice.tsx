import { AlertCircle, Check } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

export function AuthError({ title, message }: { title: string; message: string | null }) {
  if (!message) return null
  return (
    <Alert variant="destructive" className="mb-4 max-w-xl">
      <AlertCircle />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

export function AuthDone({ title, message }: { title: string; message: string }) {
  return (
    <Alert className="max-w-xl" role="status">
      <Check />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}
