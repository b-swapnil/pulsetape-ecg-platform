# Makefile for Pan-Tompkins CLI
#
# Build:
#   make          - Build the CLI
#   make clean    - Remove build artifacts
#   make test     - Run a simple test

CC ?= cc
CFLAGS ?= -Wall -Wextra -O2

SOURCES = panTompkins.c cli.c
TARGET = pan-tompkins-cli

.PHONY: all clean test

all: $(TARGET)

$(TARGET): $(SOURCES) panTompkins.h
	$(CC) $(CFLAGS) -o $@ panTompkins.c cli.c

clean:
	rm -f $(TARGET)

test: $(TARGET)
	@echo "Running basic test..."
	@echo -e "100\n200\n300\n400\n500" | ./$(TARGET) --sampleRateInHz 360
	@echo "Test complete."
