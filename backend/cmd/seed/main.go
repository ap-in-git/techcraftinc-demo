package main

import (
	"flag"
	"fmt"
	"os"

	"go.uber.org/zap"

	"ticketbooking/internal/config"
	"ticketbooking/internal/database"
	applogger "ticketbooking/internal/logger"
	"ticketbooking/internal/seed"
)

func main() {
	reset := flag.Bool("reset", false, "truncate all application tables before seeding (destructive)")
	flag.Parse()

	cfg := config.Load()

	lg, closeLog, err := applogger.New(cfg.LogLevel, cfg.LogFormat, cfg.LogFile)
	if err != nil {
		fmt.Fprintf(os.Stderr, "logger init failed: %v\n", err)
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

	if *reset {
		if err := seed.Reset(db); err != nil {
			fatal("reset + seed failed", err)
		}
	} else {
		if err := seed.Apply(db); err != nil {
			fatal("seed failed", err)
		}
	}

	mode := "seeded (idempotent)"
	if *reset {
		mode = "reset + seeded"
	}
	lg.Info("database seeded",
		zap.String("mode", mode),
		zap.String("event_id", seed.EventID),
		zap.Int("tiers", 3),
		zap.Int("users", 3),
	)

	fmt.Printf("Database: %s [%s]\n", maskDSN(cfg.DatabaseURL), mode)
	fmt.Printf("  event  %s  %s — %s\n", seed.EventID, seed.EventName, seed.EventVenue)
	fmt.Printf("  tiers  VIP $100 ×50 · Front Row $50 ×100 · GA $10 ×500\n")
	fmt.Printf("  users  Ava Chen, Kenji Sato, Zanele Dlamini\n")
}

// maskDSN hides credentials when printing the connection target.
func maskDSN(dsn string) string {
	for i := 0; i < len(dsn)-1; i++ {
		if dsn[i] == '/' && dsn[i+1] == '/' {
			rest := dsn[i+2:]
			at := -1
			for j := 0; j < len(rest); j++ {
				if rest[j] == '@' {
					at = j
					break
				}
			}
			if at >= 0 {
				return dsn[:i+2] + "***@" + rest[at+1:]
			}
			return dsn
		}
	}
	return dsn
}
