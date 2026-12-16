package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"go.uber.org/zap"

	"ticketbooking/internal/config"
	"ticketbooking/internal/database"
	applogger "ticketbooking/internal/logger"
	"ticketbooking/internal/service"
)

// cmd/reaper is a standalone hold-expiry worker process. Run it alongside the
// API server (for example as a separate pod/process):
//
//	go run ./cmd/reaper
//
// It applies migrations, then ticks every REAPER_INTERVAL (default 5s) until
// interrupted.
func main() {
	cfg := config.Load()

	lg, closeLog, err := applogger.New(cfg.LogLevel, cfg.LogFormat, cfg.LogFile)
	if err != nil {
		println("logger init failed:", err.Error())
		os.Exit(1)
	}
	defer closeLog()

	fatal := func(msg string, err error) {
		lg.Error(msg, zap.Error(err))
		_ = lg.Sync()
		os.Exit(1)
	}

	db, err := database.Connect(cfg.DatabaseURL, lg)
	if err != nil {
		fatal("database connection failed", err)
	}
	if err := database.Migrate(db); err != nil {
		fatal("database migration failed", err)
	}

	svc := service.New(db, lg)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	lg.Info("starting hold reaper command",
		zap.String("interval", cfg.ReaperInterval.String()),
	)
	svc.RunReaper(ctx, cfg.ReaperInterval)
}
