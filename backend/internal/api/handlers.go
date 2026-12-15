package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"ticketbooking/internal/service"
)

func writeJSON(c *gin.Context, status int, body []byte) {
	c.Data(status, "application/json; charset=utf-8", body)
}

func writeError(c *gin.Context, status int, code, message string) {
	body, _ := json.Marshal(service.ErrorEnvelope{Error: service.ErrorBody{Code: code, Message: message}})
	c.Data(status, "application/json; charset=utf-8", body)
}

func writeInternal(c *gin.Context, context string, err error) {
	log.Printf("ERROR %s: %v", context, err)
	writeError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Unexpected server error.")
}

func healthHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		if err := svc.Ping(c.Request.Context()); err != nil {
			// Log the underlying cause server-side; keep the public body generic.
			log.Printf("ERROR healthz: database unavailable: %v", err)
			writeError(c, http.StatusServiceUnavailable, "DATABASE_UNAVAILABLE", "Database is not reachable.")
			return
		}
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	}
}

func listEventsHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		events, err := svc.ListEvents(c.Request.Context())
		if err != nil {
			writeInternal(c, "list events", err)
			return
		}
		body, err := json.Marshal(events)
		if err != nil {
			writeInternal(c, "marshal events", err)
			return
		}
		writeJSON(c, http.StatusOK, body)
	}
}

func getEventHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		ev, err := svc.GetEvent(c.Request.Context(), c.Param("id"))
		if errors.Is(err, service.ErrNotFound) {
			writeError(c, http.StatusNotFound, "EVENT_NOT_FOUND", "Event not found.")
			return
		}
		if err != nil {
			writeInternal(c, "get event", err)
			return
		}
		body, err := json.Marshal(ev)
		if err != nil {
			writeInternal(c, "marshal event", err)
			return
		}
		writeJSON(c, http.StatusOK, body)
	}
}

func listUsersHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		users, err := svc.ListUsers(c.Request.Context())
		if err != nil {
			writeInternal(c, "list users", err)
			return
		}
		body, err := json.Marshal(users)
		if err != nil {
			writeInternal(c, "marshal users", err)
			return
		}
		writeJSON(c, http.StatusOK, body)
	}
}

func listUserBookingsHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		bookings, err := svc.ListUserBookings(c.Request.Context(), c.Param("id"))
		if errors.Is(err, service.ErrNotFound) {
			writeError(c, http.StatusNotFound, "USER_NOT_FOUND", "Unknown mock user.")
			return
		}
		if err != nil {
			writeInternal(c, "list user bookings", err)
			return
		}
		body, err := json.Marshal(bookings)
		if err != nil {
			writeInternal(c, "marshal bookings", err)
			return
		}
		writeJSON(c, http.StatusOK, body)
	}
}

func getBookingHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		booking, err := svc.GetBooking(c.Request.Context(), c.Param("id"))
		if errors.Is(err, service.ErrNotFound) {
			writeError(c, http.StatusNotFound, "BOOKING_NOT_FOUND", "Booking not found.")
			return
		}
		if err != nil {
			writeInternal(c, "get booking", err)
			return
		}
		body, err := json.Marshal(booking)
		if err != nil {
			writeInternal(c, "marshal booking", err)
			return
		}
		writeJSON(c, http.StatusOK, body)
	}
}

func createBookingHandler(svc *service.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Headers are validated by the service; decode the body first so
		// malformed JSON always yields a clear 400.
		var in service.CreateBookingInput
		if err := json.NewDecoder(c.Request.Body).Decode(&in); err != nil {
			writeError(c, http.StatusBadRequest, "INVALID_REQUEST", "Request body must be valid JSON.")
			return
		}
		userID := strings.TrimSpace(c.GetHeader("X-User-Id"))
		idemKey := strings.TrimSpace(c.GetHeader("Idempotency-Key"))

		status, body, err := svc.CreateBooking(c.Request.Context(), userID, idemKey, in)
		if err != nil {
			writeInternal(c, "create booking", err)
			return
		}
		writeJSON(c, status, body)
	}
}
