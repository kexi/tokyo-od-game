#pragma once
#include "Data.hpp"
#include <iostream>
#include <sstream>

// The log rows written while it lives (log() writes each to std::clog).
class LogCapture {
    std::ostringstream text;
    std::streambuf* previous;

  public:
    LogCapture() : previous(std::clog.rdbuf(text.rdbuf())) {}
    ~LogCapture() { std::clog.rdbuf(previous); }
    LogCapture(const LogCapture&) = delete;
    LogCapture& operator=(const LogCapture&) = delete;
    std::vector<tokyo::Json> rows(const std::string& event) const {
        std::vector<tokyo::Json> found;
        std::istringstream lines(text.str());
        for (std::string line; std::getline(lines, line);) {
            const auto row = tokyo::Json::parse(line, nullptr, false);
            const bool wanted = row.is_object() && row.value("event", "") == event;
            if (wanted)
                found.push_back(row);
        }
        return found;
    }
};
