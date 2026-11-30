import { useEffect, useRef, useState } from "react";
import { MessageCircle, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { answerPreset, buildFacts, matchPreset, PRESET_QUESTIONS, type PresetId } from "@/lib/returnwise/assistant";
import { monthLabel, type Line } from "@/lib/returnwise/analytics";
import { askAssistant } from "@/lib/returnwise/server.functions";
import { getToken } from "@/lib/returnwise/client";

type Msg = { role: "user" | "bot"; text: string; source?: string };

/** "Ask ReturnWise": ready-made questions answered from the data; typed questions go to AI with aggregates only. */
export function AssistantPanel({ lines, all, month }: { lines: Line[]; all: Line[]; month: string }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const period = month === "all" ? "all months" : monthLabel(month);
  useEffect(() => { end.current?.scrollIntoView?.({ behavior: "smooth" }); }, [msgs, busy]);

  const add = (...m: Msg[]) => setMsgs((prev) => [...prev, ...m]);
  const preset = (id: PresetId, q: string) => add({ role: "user", text: q }, { role: "bot", text: answerPreset(id, lines, all), source: "From your data" });

  async function ask(q: string) {
    const question = q.trim();
    const token = getToken();
    if (!question || busy || !token) return;
    setText("");
    add({ role: "user", text: question });
    setBusy(true);
    try {
      const r = await askAssistant({ data: { token, question, facts: JSON.stringify(buildFacts(lines, all, month)) } });
      if (r.ok) { add({ role: "bot", text: r.answer, source: `AI · ${r.source}` }); return; }
      throw new Error("AI unavailable");
    } catch {
      const id = matchPreset(question);
      add(id
        ? { role: "bot", text: `AI is unavailable right now, so here is the closest answer from your data. ${answerPreset(id, lines, all)}`, source: "From your data" }
        : { role: "bot", text: "AI is unavailable right now. Try one of the ready-made questions below. They work without AI.", source: "ReturnWise" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} className="fixed bottom-24 right-4 z-40 h-12 md:bottom-16 md:right-5 gap-2 rounded-full px-5 shadow-lg" aria-label="Ask ReturnWise">
        <MessageCircle className="h-5 w-5" /> Ask ReturnWise
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b p-4 text-left">
            <SheetTitle className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-primary" /> Ask ReturnWise</SheetTitle>
            <SheetDescription>Answers use your data for {period}. Ready-made questions work even without AI.</SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            {msgs.length === 0 && <p className="text-sm text-muted-foreground">Tap a question below or type your own, e.g. "Why are kurtis returned on Meesho?"</p>}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "bg-primary text-primary-foreground" : "border bg-card"}`}>
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.source && <p className="mt-1 text-[11px] text-muted-foreground">{m.source}</p>}
                </div>
              </div>
            ))}
            {busy && <p className="text-sm text-muted-foreground">Thinking…</p>}
            <div ref={end} />
          </div>

          <div className="space-y-3 border-t p-4">
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
              {PRESET_QUESTIONS.map((p) => (
                <button key={p.id} type="button" disabled={busy} onClick={() => preset(p.id, p.q)}
                  className="shrink-0 whitespace-nowrap rounded-full border bg-card px-3 py-1 text-xs hover:bg-accent disabled:opacity-50">{p.q}</button>
              ))}
            </div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
              <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={400} placeholder="Ask about your returns…" aria-label="Your question" />
              <Button type="submit" size="icon" disabled={busy || !text.trim()} aria-label="Send"><Send className="h-4 w-4" /></Button>
            </form>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
