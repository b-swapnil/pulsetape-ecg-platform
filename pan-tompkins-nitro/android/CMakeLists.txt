project(NitroPanTompkinsNitro)
cmake_minimum_required(VERSION 3.9.0)

set (PACKAGE_NAME NitroPanTompkinsNitro)
set (CMAKE_VERBOSE_MAKEFILE ON)
set (CMAKE_CXX_STANDARD 20)

# Define C++ library and add all sources
add_library(${PACKAGE_NAME} SHARED
        src/main/cpp/cpp-adapter.cpp
        # C++ HybridObject wrapper
        ../cpp/HybridPanTompkins.cpp
        # Vendored C library (via symlink)
        ../cpp/PanTompkinsQRS/panTompkins.c
)

# Add Nitrogen specs :)
include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/NitroPanTompkinsNitro+autolinking.cmake)

# Set up local includes
include_directories(
        "src/main/cpp"
        "../cpp"
        # Vendored C library headers (via symlink)
        "../cpp/PanTompkinsQRS"
)

find_library(LOG_LIB log)

# Link all libraries together
target_link_libraries(
        ${PACKAGE_NAME}
        ${LOG_LIB}
        android                                   # <-- Android core
)
