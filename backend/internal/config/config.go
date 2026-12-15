package config

import (
	"os"
	"strconv"
	"time"
)

// Config holds runtime configuration loaded from environment variables.
type Config struct {
	Port           string
	DatabaseURL    string
	ReaperInterval time.Duration
	RunReaper      bool
	Env            string
	LogLevel       string
	LogFormat      string
	LogFile        string
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// Load reads configuration from the environment with local-dev defaults
// matching the podman Postgres container (host port 5433).
func Load() Config {
	reaperInterval := 5 * time.Second
	if raw := os.Getenv("REAPER_INTERVAL"); raw != "" {
		if d, err := time.ParseDuration(raw); err == nil && d > 0 {
			reaperInterval = d
		}
	}

	runReaper := true
	if raw := os.Getenv("RUN_REAPER"); raw != "" {
		if b, err := strconv.ParseBool(raw); err == nil {
			runReaper = b
		}
	}

	env := getenv("APP_ENV", "development")

	// Format defaults to json in production, console elsewhere.
	defaultFormat := "console"
	if env == "production" {
		defaultFormat = "json"
	}
	logFormat := getenv("LOG_FORMAT", defaultFormat)

	// LOG_FILE defaults to logs/backend.log; set "-" / "off" to disable the file.
	logFile := "logs/backend.log"
	if raw, ok := os.LookupEnv("LOG_FILE"); ok {
		logFile = raw
	}

	return Config{
		Port:           getenv("PORT", "8080"),
		DatabaseURL:    getenv("DATABASE_URL", "postgres://ticket:ticket_secret@localhost:5433/ticket_booking?sslmode=disable"),
		ReaperInterval: reaperInterval,
		RunReaper:      runReaper,
		Env:            env,
		LogLevel:       getenv("LOG_LEVEL", "info"),
		LogFormat:      logFormat,
		LogFile:        logFile,
	}
}
