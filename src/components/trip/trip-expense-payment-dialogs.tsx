"use client"

import { useState } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { applyGroupPatchOptimistic } from "@/lib/group-patch-optimistic"
import { todayIsoDate } from "@/lib/ids"
import { formatMoney, fromPaise, parseAmount, toPaise } from "@/lib/money"
import {
  allocateByWeight,
  evenPercents,
  exactComplete,
  sharesComplete,
  shareTotal,
} from "@/lib/shares"
import type { Expense, Group, Payment, PublicProfile, SplitMode } from "@/lib/types"

type FormProps = {
  group: Group
  profile: PublicProfile
  busy: boolean
  onSaved: () => void
  onGroup: (group: Group) => void
  onBusy: (value: boolean) => void
}
type DialogProps = FormProps & { open: boolean; onOpen: (open: boolean) => void }

const NOT_A_NUMBER = "Amount has to be a real number."

function mySeat(group: Group, profileId: string) {
  return group.members.find((member) => member.profileId === profileId) ?? null
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

function MemberPicker({
  label,
  group,
  value,
  onChange,
}: {
  label: string
  group: Group
  value: string
  onChange: (memberId: string) => void
}) {
  return (
    <div className="space-y-1.5" role="group" aria-label={label}>
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-2">
        {group.members.map((member) => (
          <Button
            key={member.id}
            type="button"
            variant={value === member.id ? "default" : "outline"}
            aria-pressed={value === member.id}
            onClick={() => onChange(member.id)}
          >
            {member.name}
          </Button>
        ))}
      </div>
    </div>
  )
}

export function ExpenseDialog({
  open,
  onOpen,
  expense,
  defaultDate,
  ...form
}: DialogProps & { expense: Expense | null; defaultDate?: string | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpen}>
      {open ? (
        <ExpenseForm
          key={expense?.id ?? `new-${defaultDate ?? "today"}`}
          expense={expense}
          defaultDate={defaultDate}
          {...form}
        />
      ) : null}
    </Dialog>
  )
}

const SPLITS: Array<{ id: SplitMode; label: string }> = [
  { id: "equal", label: "Equally" },
  { id: "exact", label: "Exact amounts" },
  { id: "percent", label: "By percent" },
]

function asText(shares: Record<string, number>) {
  return Object.fromEntries(Object.entries(shares).map(([id, value]) => [id, String(value)]))
}

/** An even starting point for the amounts or percentages people then adjust. */
function evenShares(split: SplitMode, ids: string[], amount: number) {
  const percents = evenPercents(ids)
  if (split === "percent") return asText(percents)
  if (split === "equal" || amount <= 0) return {}
  const equalWeights = Object.fromEntries(ids.map((id) => [id, 1]))
  const cuts = allocateByWeight(toPaise(amount), ids, equalWeights)
  return asText(Object.fromEntries([...cuts].map(([id, paise]) => [id, fromPaise(paise)])))
}

function ExpenseForm({
  group,
  profile,
  expense,
  defaultDate,
  busy,
  onSaved,
  onGroup,
  onBusy,
}: FormProps & { expense: Expense | null; defaultDate?: string | null }) {
  const seat = mySeat(group, profile.id)
  const everyone = group.members.map((member) => member.id)
  const [date, setDate] = useState(expense?.date ?? defaultDate ?? todayIsoDate())
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "")
  const [reason, setReason] = useState(expense?.reason ?? "")
  const [paidBy, setPaidBy] = useState(expense?.paidByMemberId ?? seat?.id ?? everyone[0] ?? "")
  const [participants, setParticipants] = useState<string[]>(expense?.participantIds ?? everyone)
  const [split, setSplit] = useState<SplitMode>(expense?.split ?? "equal")
  const [shares, setShares] = useState<Record<string, string>>(asText(expense?.shares ?? {}))
  /** Until someone types their own numbers, shares follow the amount and the people. */
  const [typedShares, setTypedShares] = useState(Boolean(expense && expense.split !== "equal"))
  const [error, setError] = useState<string | null>(null)

  const total = parseAmount(amount) ?? 0
  const shownShares = typedShares ? shares : evenShares(split, participants, total)
  const numbers = Object.fromEntries(
    participants.map((id) => [id, Number(shownShares[id] || 0)])
  )
  const left = (split === "percent" ? 10000 : toPaise(total)) - shareTotal(participants, numbers)
  const leftText =
    split === "percent" ? `${Math.abs(left) / 100}%` : formatMoney(fromPaise(Math.abs(left)), group.currency)

  function pickSplit(next: SplitMode) {
    setSplit(next)
    setTypedShares(false)
    setError(null)
  }

  function save() {
    const parsed = parseAmount(amount)
    if (!parsed) return setError(NOT_A_NUMBER)
    if (split === "percent" && !sharesComplete(participants, numbers)) {
      return setError(
        left === 0
          ? "Give everyone on the bill more than 0%, or take them off it."
          : "The percentages have to add up to 100%."
      )
    }
    if (split === "exact" && !exactComplete(participants, numbers, parsed)) {
      return setError(`The amounts have to add up to ${formatMoney(parsed, group.currency)}.`)
    }
    applyGroupPatchOptimistic({
      group,
      profile,
      body: {
        action: expense ? "update-expense" : "add-expense",
        ...(expense ? { expenseId: expense.id } : {}),
        date,
        amount: parsed,
        reason,
        paidByMemberId: paidBy,
        participantIds: participants,
        split,
        shares: split === "equal" ? {} : numbers,
      },
      onGroup,
      onError: setError,
      onBusy,
      onDone: onSaved,
    })
  }

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{expense ? "Edit spend" : "Log a spend"}</DialogTitle>
        <DialogDescription>Uncheck anyone who was not on this bill.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="date">Date</Label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="amount">Amount</Label>
            <Input
              id="amount"
              inputMode="decimal"
              placeholder="2400"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reason">Reason</Label>
          <Textarea
            id="reason"
            placeholder="Airport cabs + toll"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <MemberPicker label="Who paid" group={group} value={paidBy} onChange={setPaidBy} />
        <div className="space-y-1.5" role="group" aria-label="Split">
          <Label>Split</Label>
          <div className="flex flex-wrap gap-2">
            {SPLITS.map((item) => (
              <Button
                key={item.id}
                type="button"
                size="sm"
                variant={split === item.id ? "default" : "outline"}
                aria-pressed={split === item.id}
                onClick={() => pickSplit(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label>On the bill</Label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setParticipants(participants.length === everyone.length ? [paidBy] : everyone)
              }
            >
              {participants.length === everyone.length ? "Only payer" : "Everyone"}
            </Button>
          </div>
          <div className="space-y-2">
            {group.members.map((member) => {
              const on = participants.includes(member.id)
              return (
                <div key={member.id} className="flex min-h-8 items-center gap-2 text-sm">
                  <label className="flex flex-1 items-center gap-2">
                    <Checkbox
                      checked={on}
                      onCheckedChange={(checked) =>
                        setParticipants(
                          checked === true
                            ? everyone.filter((id) => id === member.id || participants.includes(id))
                            : participants.filter((id) => id !== member.id)
                        )
                      }
                    />
                    <span>{member.name}</span>
                  </label>
                  {on && split !== "equal" ? (
                    <span className="flex items-center gap-1">
                      <Input
                        aria-label={`${member.name}'s share`}
                        inputMode="decimal"
                        className="h-8 w-24 text-right"
                        value={shownShares[member.id] ?? ""}
                        onChange={(event) => {
                          setShares({
                            ...shownShares,
                            [member.id]: event.target.value.replace(/[^\d.]/g, ""),
                          })
                          setTypedShares(true)
                        }}
                      />
                      {split === "percent" ? <span className="text-muted-foreground">%</span> : null}
                    </span>
                  ) : null}
                </div>
              )
            })}
          </div>
          {split !== "equal" && left !== 0 && total > 0 ? (
            <p className="text-xs text-stamp" role="status">
              {left > 0 ? `${leftText} left to split.` : `${leftText} too much.`}
            </p>
          ) : null}
        </div>
        <FormError message={error} />
      </div>
      <DialogFooter>
        <Button disabled={busy} onClick={save}>
          {expense ? "Save changes" : "Save spend"}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function PaymentDialog({
  open,
  onOpen,
  editingPayment = null,
  ...form
}: DialogProps & { editingPayment?: Payment | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpen}>
      {open ? (
        <PaymentForm key={editingPayment?.id ?? "new"} payment={editingPayment} {...form} />
      ) : null}
    </Dialog>
  )
}

function PaymentForm({
  group,
  profile,
  busy,
  payment,
  onSaved,
  onGroup,
  onBusy,
}: FormProps & { payment: Payment | null }) {
  const me = mySeat(group, profile.id)?.id ?? group.members[0]?.id ?? ""
  const [date, setDate] = useState(payment?.date ?? todayIsoDate())
  const [amount, setAmount] = useState(payment ? String(payment.amount) : "")
  const [fromId, setFromId] = useState(payment?.fromMemberId ?? me)
  const [toId, setToId] = useState(
    payment?.toMemberId ?? group.members.find((member) => member.id !== me)?.id ?? ""
  )
  const [error, setError] = useState<string | null>(null)

  function save() {
    const parsed = parseAmount(amount)
    if (!parsed) return setError(NOT_A_NUMBER)
    applyGroupPatchOptimistic({
      group,
      profile,
      body: {
        action: payment ? "update-payment" : "add-payment",
        ...(payment ? { paymentId: payment.id } : {}),
        date,
        amount: parsed,
        fromMemberId: fromId,
        toMemberId: toId,
      },
      onGroup,
      onError: setError,
      onBusy,
      onDone: onSaved,
    })
  }

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{payment ? "Edit paid back" : "Record paid back"}</DialogTitle>
        <DialogDescription>
          Someone paid someone back, in cash or by transfer. This lowers what is owed.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="pay-date">Date</Label>
            <Input
              id="pay-date"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-amount">Amount</Label>
            <Input
              id="pay-amount"
              inputMode="decimal"
              placeholder="800"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </div>
        </div>
        <MemberPicker label="Who paid" group={group} value={fromId} onChange={setFromId} />
        <MemberPicker label="Who received" group={group} value={toId} onChange={setToId} />
        <FormError message={error} />
      </div>
      <DialogFooter>
        <Button disabled={busy} onClick={save}>
          {payment ? "Save changes" : "Save payment"}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
