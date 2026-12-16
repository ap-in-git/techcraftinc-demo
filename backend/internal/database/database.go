package database

import (
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"time"

	"go.uber.org/zap"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	applogger "ticketbooking/internal/logger"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// Connect opens a GORM Postgres connection with sane pool limits and pings it.
// When a zap logger is supplied, SQL errors, slow queries and (at debug level)
// individual SQL statements are logged through it.
func Connect(databaseURL string, loggers ...*zap.Logger) (*gorm.DB, error) {
	return ConnectWithPool(databaseURL, 25, 10, loggers...)
}

// ConnectWithPool opens a GORM Postgres connection with configurable
// database/sql pool limits. Higher limits let concurrent read-only requests
// (for example sold-out availability checks) proceed without queueing behind
// a small pool.
func ConnectWithPool(databaseURL string, maxOpen, maxIdle int, loggers ...*zap.Logger) (*gorm.DB, error) {
	if maxOpen <= 0 {
		maxOpen = 25
	}
	if maxIdle <= 0 || maxIdle > maxOpen {
		maxIdle = maxOpen
		if maxIdle > 10 && maxOpen > 10 {
			maxIdle = 10
		}
	}
	var gormLogger logger.Interface = logger.Default.LogMode(logger.Silent)
	var appLog *zap.Logger
	if len(loggers) > 0 && loggers[0] != nil {
		appLog = loggers[0]
		gormLogger = applogger.GormLogger(appLog)
	}

	db, err := gorm.Open(postgres.Open(databaseURL), &gorm.Config{
		Logger:  gormLogger,
		NowFunc: func() time.Time { return time.Now().UTC() },
	})
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		return nil, fmt.Errorf("sql db: %w", err)
	}
	sqlDB.SetMaxOpenConns(maxOpen)
	sqlDB.SetMaxIdleConns(maxIdle)
	sqlDB.SetConnMaxLifetime(5 * time.Minute)

	if err := sqlDB.Ping(); err != nil {
		if appLog != nil {
			appLog.Error("database ping failed", zap.Error(err))
		}
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return db, nil
}

// migrationAdvisoryLockKey is a fixed PostgreSQL advisory lock key used to
// serialize schema migrations when multiple API instances start concurrently.
const migrationAdvisoryLockKey int64 = 0x7465636863726166 // "techcraf"

// Migrate applies embedded SQL migrations once each, tracked in schema_migrations.
// It holds a session-level PostgreSQL advisory lock on a dedicated connection so
// concurrent API instances starting against the same database do not race.
func Migrate(db *gorm.DB) error {
	return db.Connection(func(conn *gorm.DB) error {
		if err := conn.Exec(`SELECT pg_advisory_lock(?)`, migrationAdvisoryLockKey).Error; err != nil {
			return fmt.Errorf("acquire migration lock: %w", err)
		}
		defer func() {
			_ = conn.Exec(`SELECT pg_advisory_unlock(?)`, migrationAdvisoryLockKey).Error
		}()
		return migrateLocked(conn)
	})
}

func migrateLocked(db *gorm.DB) error {
	if err := db.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
		version text PRIMARY KEY,
		applied_at timestamptz NOT NULL DEFAULT now()
	)`).Error; err != nil {
		return fmt.Errorf("create schema_migrations: %w", err)
	}

	entries, err := fs.ReadDir(migrationsFS, "migrations")
	if err != nil {
		return fmt.Errorf("read migrations: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".sql") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	for _, name := range names {
		var count int64
		if err := db.Raw(`SELECT count(*) FROM schema_migrations WHERE version = ?`, name).Scan(&count).Error; err != nil {
			return fmt.Errorf("check migration %s: %w", name, err)
		}
		if count > 0 {
			continue
		}
		body, err := migrationsFS.ReadFile("migrations/" + name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		err = db.Transaction(func(tx *gorm.DB) error {
			if err := tx.Exec(string(body)).Error; err != nil {
				return fmt.Errorf("execute migration %s: %w", name, err)
			}
			if err := tx.Exec(`INSERT INTO schema_migrations (version) VALUES (?)`, name).Error; err != nil {
				return fmt.Errorf("record migration %s: %w", name, err)
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	return nil
}
