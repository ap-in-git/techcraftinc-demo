package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"ticketbooking/internal/api"
	"ticketbooking/internal/config"
	"ticketbooking/internal/database"
	applogger "ticketbooking/internal/logger"
	"ticketbooking/internal/service"
)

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

	lg.Info("starting ticket booking API",
		zap.String("env", cfg.Env),
		zap.String("port", cfg.Port),
		zap.String("log_level", cfg.LogLevel),
		zap.String("log_format", cfg.LogFormat),
		zap.String("log_file", cfg.LogFile),
		zap.Int("db_max_open_conns", cfg.DBMaxOpenConns),
		zap.Int("db_max_idle_conns", cfg.DBMaxIdleConns),
		zap.Bool("run_outbox", cfg.RunOutbox),
		zap.Duration("outbox_interval", cfg.OutboxInterval),
	)

	db, err := database.ConnectWithPool(cfg.DatabaseURL, cfg.DBMaxOpenConns, cfg.DBMaxIdleConns, lg)
	if err != nil {
		fatal("database connection failed", err)
	}
	if err := database.Migrate(db); err != nil {
		fatal("database migration failed", err)
	}

	svc := service.New(db, lg)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if cfg.RunOutbox {
		go svc.RunOutbox(ctx, cfg.OutboxInterval)
	}

	if cfg.Env == "production" {
		gin.SetMode(gin.ReleaseMode)
	}
	router := api.NewRouter(svc, lg)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		lg.Info("http server listening", zap.String("addr", srv.Addr))
		errCh <- srv.ListenAndServe()
	}()

	select {
	case <-ctx.Done():
		lg.Info("shutdown signal received")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			fatal("http server error", err)
		}
		return
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		lg.Error("graceful shutdown failed", zap.Error(err))
	} else {
		lg.Info("server stopped gracefully")
	}
}
