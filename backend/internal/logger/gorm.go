package logger

import (
	"context"
	"errors"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// GormLogger returns a GORM logger that writes through zap. SQL errors are
// logged at ERROR, slow queries (>200ms) at WARN, and individual queries at
// DEBUG (only when LOG_LEVEL=debug).
func GormLogger(l *zap.Logger) gormlogger.Interface {
	if l == nil {
		l = zap.NewNop()
	}
	return &gormZapLogger{
		log:           l,
		level:         gormlogger.Warn,
		slowThreshold: 200 * time.Millisecond,
	}
}

type gormZapLogger struct {
	log           *zap.Logger
	level         gormlogger.LogLevel
	slowThreshold time.Duration
}

func (g *gormZapLogger) LogMode(level gormlogger.LogLevel) gormlogger.Interface {
	cp := *g
	cp.level = level
	return &cp
}

func (g *gormZapLogger) Info(ctx context.Context, msg string, data ...interface{}) {
	FromContext(ctx, g.log).Sugar().Debugf(msg, data...)
}

func (g *gormZapLogger) Warn(ctx context.Context, msg string, data ...interface{}) {
	FromContext(ctx, g.log).Sugar().Warnf(msg, data...)
}

func (g *gormZapLogger) Error(ctx context.Context, msg string, data ...interface{}) {
	FromContext(ctx, g.log).Sugar().Errorf(msg, data...)
}

func (g *gormZapLogger) Trace(ctx context.Context, begin time.Time, fc func() (string, int64), err error) {
	elapsed := time.Since(begin)
	l := FromContext(ctx, g.log)

	switch {
	case err != nil && !errors.Is(err, gorm.ErrRecordNotFound):
		sql, rows := fc()
		l.Error("sql error",
			zap.Error(err),
			zap.String("sql", sql),
			zap.Int64("rows", rows),
			zap.Duration("elapsed", elapsed),
		)
	case elapsed > g.slowThreshold && g.slowThreshold != 0:
		sql, rows := fc()
		l.Warn("slow sql",
			zap.String("sql", sql),
			zap.Int64("rows", rows),
			zap.Duration("elapsed", elapsed),
			zap.Duration("threshold", g.slowThreshold),
		)
	case g.level >= gormlogger.Info:
		sql, rows := fc()
		l.Debug("sql",
			zap.String("sql", sql),
			zap.Int64("rows", rows),
			zap.Duration("elapsed", elapsed),
		)
	}
}
