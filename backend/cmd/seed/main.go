package main

import (
	"flag"
	"fmt"
	"log"

	"ticketbooking/internal/config"
	"ticketbooking/internal/database"
	"ticketbooking/internal/seed"
)

func main() {
	reset := flag.Bool("reset", false, "truncate all application tables before seeding (destructive)")
	flag.Parse()

	cfg := config.Load()

	db, err := database.Connect(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	if err := database.Migrate(db); err != nil {
		log.Fatalf("migrate: %v", err)
	}

	if *reset {
		if err := seed.Reset(db); err != nil {
			log.Fatalf("reset + seed: %v", err)
		}
	} else {
		if err := seed.Apply(db); err != nil {
			log.Fatalf("seed: %v", err)
		}
	}

	mode := "seeded (idempotent)"
	if *reset {
		mode = "reset + seeded"
	}
	fmt.Printf("Database: %s [%s]\n", maskDSN(cfg.DatabaseURL), mode)
	fmt.Printf("  event  %s  %s — %s\n", seed.EventID, seed.EventName, seed.EventVenue)
	fmt.Printf("  tiers  VIP $100 ×50 · Front Row $50 ×100 · GA $10 ×500\n")
	fmt.Printf("  users  Ava Chen, Kenji Sato, Zanele Dlamini\n")
}

// maskDSN hides the password when printing the connection target.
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
