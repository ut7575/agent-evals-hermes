#!/usr/bin/env python3
"""Runs ONE Hermes Agent conversation in-process and streams JSONL events on stdout.

Why a driver instead of `hermes chat --format stream-json`?
  `hermes chat` routes every turn through a gateway daemon that it spawns per HERMES_HOME
  (~20-25 s cold start, and the daemon lingers after the turn). The platform gives every run
  a fresh HERMES_HOME for isolation, so that cost would be paid on every run. Hermes documents
  importing `run_agent.AIAgent` for in-process embedding; this driver does exactly that and
  speaks the same event protocol as `--format stream-json`, plus a full `transcript` record.

Protocol
  stdin : one JSON object {prompt, model, provider, baseUrl, toolsets, maxTurns,
          preloadSkills[], memory: bool, budgetSeconds}
  stdout: JSONL — system/init, text, tool_use, tool_result, platform, transcript, result (always last)
  Anything Hermes itself prints is redirected to stderr so stdout stays machine-readable.
  Exit code mirrors result.exit_code (0 ok, 1 agent/turn failure, 2 bad request, 3 crash).
"""
from __future__ import annotations

import json
import os
import sys
import time
import traceback

os.environ.setdefault("HERMES_YOLO_MODE", "1")  # headless: nobody can answer approval prompts (sandboxed instead)

_OUT = sys.stdout
sys.stdout = sys.stderr
_TOOL_OUTPUT_CAP = 8000
_MESSAGE_CAP = 20000


def emit(obj: dict) -> None:
    try:
        _OUT.write(json.dumps({**obj, "timestamp": int(time.time() * 1000)}, ensure_ascii=False, default=str) + "\n")
        _OUT.flush()
    except (BrokenPipeError, OSError):
        pass


def _cap(value, n: int):
    s = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    return s if len(s) <= n else s[:n] + f"... ({len(s) - n} more chars)"


class Emitter:
    def __init__(self) -> None:
        self._tool_started: dict[str, float] = {}

    def on_text_delta(self, text) -> None:
        if text:
            emit({"type": "text", "text": str(text)})

    def on_tool_progress(self, event_type, tool_name=None, preview=None, args=None, **kwargs) -> None:
        name = tool_name or "unknown"
        key = kwargs.get("tool_call_id") or name
        if event_type == "tool.started":
            self._tool_started[key] = time.time()
            payload = {"type": "tool_use", "name": name}
            if kwargs.get("tool_call_id"):
                payload["tool_call_id"] = kwargs["tool_call_id"]
            if isinstance(args, dict):
                payload["input"] = args
            emit(payload)
        elif event_type == "tool.completed":
            duration = kwargs.get("duration") or (time.time() - self._tool_started.pop(key, time.time()))
            emit({
                "type": "tool_result",
                "name": name,
                **({"tool_call_id": kwargs["tool_call_id"]} if kwargs.get("tool_call_id") else {}),
                "output": _cap(str(kwargs.get("result") or ""), _TOOL_OUTPUT_CAP),
                "duration_ms": int(float(duration) * 1000),
                "is_error": bool(kwargs.get("is_error", False)),
            })


def result_record(data: dict, started: float, exit_code: int) -> dict:
    rec = {
        "type": "result",
        "exit_code": exit_code,
        "text": data.get("final_response") or "",
        "completed": bool(data.get("completed", exit_code == 0)),
        "api_calls": data.get("api_calls"),
        "tokens": {
            "input": data.get("input_tokens") or 0,
            "output": data.get("output_tokens") or 0,
            "total": data.get("total_tokens") or 0,
            "cache_read": data.get("cache_read_tokens") or 0,
            "cache_write": data.get("cache_write_tokens") or 0,
        },
        "duration_ms": int((time.time() - started) * 1000),
    }
    if data.get("error"):
        rec["error"] = str(data["error"])
    return rec


def main() -> int:
    started = time.time()
    try:
        req = json.loads(sys.stdin.read())
        prompt, model = req["prompt"], req["model"]
    except Exception as exc:  # noqa: BLE001
        emit({"type": "result", "exit_code": 2, "text": "", "error": f"bad driver request: {exc}", "tokens": {}})
        return 2

    emit({"type": "system", "subtype": "init", "model": model, "driver": "agent-evals/hermes-driver@1",
          "toolsets": req.get("toolsets"), "cwd": os.getcwd()})
    try:
        from agent.ssl_verify import install_truststore

        install_truststore()
        from run_agent import AIAgent

        ephemeral = None
        skills = req.get("preloadSkills") or []
        if skills:
            from agent.skill_commands import build_preloaded_skills_prompt

            text, loaded, missing = build_preloaded_skills_prompt(skills)
            if missing:
                raise RuntimeError(f"preloaded skills not found in HERMES_HOME: {missing}")
            ephemeral = text or None
            emit({"type": "platform", "note": "skills preloaded into system prompt", "skills": loaded})

        em = Emitter()
        agent = AIAgent(
            model=model,
            provider=req.get("provider") or "openrouter",
            base_url=req.get("baseUrl") or "https://openrouter.ai/api/v1",
            api_key=os.environ.get("OPENROUTER_API_KEY"),
            max_iterations=int(req.get("maxTurns") or 25),
            enabled_toolsets=req.get("toolsets") or None,
            quiet_mode=True,
            ephemeral_system_prompt=ephemeral,
            # The workspace is the task; never pick up stray AGENTS.md/SOUL.md context files.
            skip_context_files=True,
            skip_memory=not bool(req.get("memory")),
            # Background self-review writes memories/skills after the turn: it would leak state and cost tokens.
            skip_background_review=True,
            cwd=os.getcwd(),
            run_budget_seconds=req.get("budgetSeconds"),
        )
        agent.stream_delta_callback = em.on_text_delta
        agent.tool_progress_callback = em.on_tool_progress
        data = agent.run_conversation(prompt)
        if not isinstance(data, dict):
            data = {"final_response": "" if data is None else str(data)}
    except Exception as exc:  # noqa: BLE001
        emit({"type": "platform", "note": "driver exception", "traceback": _cap(traceback.format_exc(), 8000)})
        emit({**result_record({"error": f"{type(exc).__name__}: {exc}"}, started, 3), "completed": False})
        return 3

    messages = data.get("messages") or []
    emit({
        "type": "transcript",
        "messages": [
            {k: (_cap(v, _MESSAGE_CAP) if k == "content" and v is not None else v) for k, v in m.items()}
            if isinstance(m, dict) else _cap(m, _MESSAGE_CAP)
            for m in messages
        ],
    })
    exit_code = 1 if data.get("failed") or (data.get("error") and not data.get("final_response")) else 0
    emit(result_record(data, started, exit_code))
    return exit_code


if __name__ == "__main__":
    code = main()
    try:
        sys.stderr.flush()
    finally:
        os._exit(code)  # do not wait on non-daemon threads Hermes may have started
