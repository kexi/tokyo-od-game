# The existing transparent sign is also the Dock icon. Keep generated bitmaps in the build tree.
set(icons "${CMAKE_CURRENT_BINARY_DIR}/Drive.iconset")
file(MAKE_DIRECTORY "${icons}")
foreach(size 16 32 128 256 512)
    foreach(scale 1 2)
        math(EXPR pixels "${size} * ${scale}")
        set(label "icon_${size}x${size}")
        if(scale EQUAL 2)
            string(APPEND label "@2x")
        endif()
        execute_process(COMMAND /usr/bin/sips --resampleHeightWidth "${pixels}" "${pixels}" "${INPUT}"
            --out "${icons}/${label}.png" OUTPUT_QUIET COMMAND_ERROR_IS_FATAL ANY)
    endforeach()
endforeach()
execute_process(COMMAND /usr/bin/iconutil -c icns "${icons}" -o "${CMAKE_CURRENT_BINARY_DIR}/Drive.icns"
    COMMAND_ERROR_IS_FATAL ANY)
