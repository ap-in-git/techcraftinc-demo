package logger

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
	"go.uber.org/zap/zaptest/observer"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

func TestNewWritesToConsoleAndRotatingFile(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "nested", "backend.log")

	lg, cleanup, err := New("debug", "json", file)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	lg.Info("hello file logging", zap.String("k", "v"))
	cleanup()

	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("read log file: %v", err)
	}
	content := string(data)
	if !strings.Contains(content, `"msg":"hello file logging"`) || !strings.Contains(content, `"k":"v"`) {
		t.Fatalf("unexpected json log content: %q", content)
	}
	if !strings.HasPrefix(strings.TrimSpace(content), "{") {
		t.Fatalf("expected JSON lines, got %q", content)
	}
}

func TestNewConsoleFormat(t *testing.T) {
	file := filepath.Join(t.TempDir(), "console.log")
	lg, cleanup, err := New("info", "console", file)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	lg.Warn("console warning", zap.Int("code", 7))
	cleanup()

	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("read log file: %v", err)
	}
	content := string(data)
	if !strings.Contains(content, "WARN") || !strings.Contains(content, "console warning") || !strings.Contains(content, `"code": 7`) {
		t.Fatalf("unexpected console log content: %q", content)
	}
	if strings.HasPrefix(strings.TrimSpace(content), "{") {
		t.Fatalf("console format should not be JSON: %q", content)
	}
}

func TestNewDisablesFileOutput(t *testing.T) {
	for _, file := range []string{"", "-", "off", "none"} {
		lg, cleanup, err := New("info", "console", file)
		if err != nil {
			t.Fatalf("New(file=%q): %v", file, err)
		}
		lg.Info("stdout only")
		cleanup()
	}
}

func TestNewRejectsInvalidOptions(t *testing.T) {
	if _, _, err := New("not-a-level", "console", ""); err == nil {
		t.Fatalf("expected error for invalid level")
	}
	if _, _, err := New("info", "xml", ""); err == nil {
		t.Fatalf("expected error for invalid format")
	}
}

func TestContextLogger(t *testing.T) {
	core, obs := observer.New(zapcore.InfoLevel)
	lg := zap.New(core)

	ctx := WithLogger(context.Background(), lg)
	if got := FromContext(ctx, nil); got != lg {
		t.Fatalf("FromContext did not return the stored logger")
	}
	FromContext(ctx, nil).Info("from context")
	if got := obs.FilterMessage("from context").Len(); got != 1 {
		t.Fatalf("expected stored logger to receive message, got %d", got)
	}

	fallbackCore, fallbackObs := observer.New(zapcore.InfoLevel)
	fallback := zap.New(fallbackCore)
	if got := FromContext(context.Background(), fallback); got != fallback {
		t.Fatalf("FromContext did not return fallback")
	}
	FromContext(context.Background(), fallback).Info("from fallback")
	if got := fallbackObs.FilterMessage("from fallback").Len(); got != 1 {
		t.Fatalf("expected fallback logger to receive message, got %d", got)
	}

	// nil logger in context is ignored (falls back to nil-safe nop).
	if got := FromContext(WithLogger(context.Background(), nil), nil); got == nil {
		t.Fatalf("expected non-nil no-op logger")
	}
}

func TestGormLogger(t *testing.T) {
	core, obs := observer.New(zapcore.DebugLevel)
	base := zap.New(core)
	ctx := WithLogger(context.Background(), base)

	gl := GormLogger(base)
	gl = gl.LogMode(gormlogger.Info)

	// Debug SQL path (level >= Info).
	gl.Trace(ctx, time.Now(), func() (string, int64) { return "SELECT 1", 1 }, nil)
	if n := obs.FilterMessage("sql").Len(); n != 1 {
		t.Fatalf("expected 1 debug sql log, got %d", n)
	}

	// Slow query path.
	gl.Trace(ctx, time.Now().Add(-time.Second), func() (string, int64) { return "SELECT slow", 2 }, nil)
	slow := obs.FilterMessage("slow sql").All()
	if len(slow) != 1 {
		t.Fatalf("expected 1 slow sql log, got %d", len(slow))
	}
	if !hasKey(slow[0].Context, "elapsed") || !hasKey(slow[0].Context, "threshold") {
		t.Fatalf("slow sql log missing elapsed/threshold: %+v", slow[0].Context)
	}

	// SQL error path.
	gl.Trace(ctx, time.Now(), func() (string, int64) { return "UPDATE x", 0 }, errors.New("boom"))
	errLogs := obs.FilterMessage("sql error").All()
	if len(errLogs) != 1 || !hasKey(errLogs[0].Context, "error") {
		t.Fatalf("expected 1 sql error log with error field, got %d", len(errLogs))
	}

	// Record not found is not logged as an error.
	_, errCountBefore := 0, obs.FilterMessage("sql error").Len()
	gl.Trace(ctx, time.Now(), func() (string, int64) { return "SELECT missing", 0 }, gorm.ErrRecordNotFound)
	if obs.FilterMessage("sql error").Len() != errCountBefore {
		t.Fatalf("ErrRecordNotFound should not be logged as a SQL error")
	}

	// Sugar helpers.
	gl.Info(ctx, "info %s", "x")
	gl.Warn(ctx, "warn %s", "y")
	gl.Error(ctx, "error %s", "z")
	if obs.FilterMessage("error z").Len() != 1 {
		t.Fatalf("expected Error helper to log through zap")
	}

	// nil logger is safe.
	GormLogger(nil).Trace(context.Background(), time.Now(), func() (string, int64) { return "SELECT 1", 0 }, nil)
}

func hasKey(fields []zapcore.Field, key string) bool {
	for _, f := range fields {
		if f.Key == key {
			return true
		}
	}
	return false
}
