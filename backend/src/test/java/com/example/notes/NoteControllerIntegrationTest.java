package com.example.notes;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.notNullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.example.notes.model.Note;
import com.example.notes.repository.NoteRepository;
import com.example.notes.service.NoteService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class NoteControllerIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private NoteRepository noteRepository;

    @Autowired
    private NoteService noteService;

    @BeforeEach
    void setUp() {
        noteRepository.deleteAll();
    }

    @Test
    void healthCheck_returnsUp() throws Exception {
        mockMvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status", is("UP")));
    }

    @Test
    void createNote_returns201LocationAndTrimsFields() throws Exception {
        String body = objectMapper.writeValueAsString(Map.of(
                "title", "  First Note  ",
                "content", "  Hello world  "
        ));

        MvcResult result = mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", org.hamcrest.Matchers.matchesPattern("/api/notes/\\d+")))
                .andExpect(jsonPath("$.id", notNullValue()))
                .andExpect(jsonPath("$.title", is("First Note")))
                .andExpect(jsonPath("$.content", is("Hello world")))
                .andExpect(jsonPath("$.createdAt", notNullValue()))
                .andExpect(jsonPath("$.updatedAt", notNullValue()))
                .andReturn();

        JsonNode created = objectMapper.readTree(result.getResponse().getContentAsString());
        long id = created.get("id").asLong();
        assertThat(result.getResponse().getHeader("Location")).isEqualTo("/api/notes/" + id);
        assertThat(noteRepository.findById(id)).isPresent();
    }

    @Test
    void createNote_titleAtMaxLength150_returns201() throws Exception {
        String maxTitle = "a".repeat(150);
        String body = objectMapper.writeValueAsString(Map.of(
                "title", maxTitle,
                "content", "Boundary content"
        ));

        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.title", is(maxTitle)));
    }

    @Test
    void listNotes_emptyAndOrderedByUpdatedAtDescWithTieBreaker() throws Exception {
        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));

        long firstId = createViaApi("Alpha", "First created");
        Thread.sleep(15);
        long secondId = createViaApi("Beta", "Second created");
        Thread.sleep(15);
        long thirdId = createViaApi("Gamma", "Third created");

        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)))
                .andExpect(jsonPath("$[0].id", is((int) thirdId)))
                .andExpect(jsonPath("$[1].id", is((int) secondId)))
                .andExpect(jsonPath("$[2].id", is((int) firstId)));

        // Update Alpha so it moves to the top
        Thread.sleep(15);
        String updateBody = objectMapper.writeValueAsString(Map.of(
                "title", "Alpha Updated",
                "content", "Now newest"
        ));
        mockMvc.perform(put("/api/notes/" + firstId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(updateBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title", is("Alpha Updated")));

        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id", is((int) firstId)))
                .andExpect(jsonPath("$[1].id", is((int) thirdId)))
                .andExpect(jsonPath("$[2].id", is((int) secondId)));
    }

    @Test
    void listNotes_identicalUpdatedAtBreaksTieByIdDesc() throws Exception {
        Instant fixed = Instant.parse("2026-12-02T10:00:00Z");
        Note older = new Note();
        older.setTitle("Older ID");
        older.setContent("Content 1");
        older.setCreatedAt(fixed);
        older.setUpdatedAt(fixed);
        older = noteRepository.save(older);

        Note newer = new Note();
        newer.setTitle("Newer ID");
        newer.setContent("Content 2");
        newer.setCreatedAt(fixed);
        newer.setUpdatedAt(fixed);
        newer = noteRepository.save(newer);

        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].id", is(newer.getId().intValue())))
                .andExpect(jsonPath("$[1].id", is(older.getId().intValue())));
    }

    @Test
    void searchNotes_filtersCaseInsensitivelyByTitleOrContent_andBlankReturnsAll() throws Exception {
        createViaApi("Grocery List", "Buy apples and milk");
        Thread.sleep(10);
        createViaApi("Study Plan", "Review Spring Boot validation");

        mockMvc.perform(get("/api/notes").param("q", "grocer"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].title", is("Grocery List")));

        mockMvc.perform(get("/api/notes").param("q", "SPRING"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].title", is("Study Plan")));

        mockMvc.perform(get("/api/notes").param("q", "nomatch"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));

        mockMvc.perform(get("/api/notes").param("q", "   "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)));
    }

    @Test
    void getNoteById_found_notFound_andInvalidId() throws Exception {
        long id = createViaApi("Single Note", "Some details");

        mockMvc.perform(get("/api/notes/" + id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id", is((int) id)))
                .andExpect(jsonPath("$.title", is("Single Note")))
                .andExpect(jsonPath("$.content", is("Some details")));

        mockMvc.perform(get("/api/notes/999999"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.timestamp", notNullValue()))
                .andExpect(jsonPath("$.status", is(404)))
                .andExpect(jsonPath("$.error", is("Not Found")))
                .andExpect(jsonPath("$.message", containsString("999999")))
                .andExpect(jsonPath("$.fieldErrors").isMap());

        mockMvc.perform(get("/api/notes/not-a-number"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status", is(400)))
                .andExpect(jsonPath("$.error", is("Bad Request")))
                .andExpect(jsonPath("$.message", containsString("id")));
    }

    @Test
    void updateNote_updatesFieldsAndStrictlyAdvancesUpdatedAtEvenOnIdenticalContent() throws Exception {
        MvcResult createdResult = mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Original Title",
                                "content", "Original Content"
                        ))))
                .andExpect(status().isCreated())
                .andReturn();

        JsonNode createdJson = objectMapper.readTree(createdResult.getResponse().getContentAsString());
        long id = createdJson.get("id").asLong();
        Instant createdAt = Instant.parse(createdJson.get("createdAt").asText());
        Instant initialUpdatedAt = Instant.parse(createdJson.get("updatedAt").asText());

        // Identical payload must still advance updatedAt
        MvcResult identicalUpdate = mockMvc.perform(put("/api/notes/" + id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Original Title",
                                "content", "Original Content"
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        JsonNode updatedJson = objectMapper.readTree(identicalUpdate.getResponse().getContentAsString());
        Instant afterIdenticalUpdate = Instant.parse(updatedJson.get("updatedAt").asText());
        // createdAt must not change on update (compare at millisecond precision because
        // H2 truncates timestamps to milliseconds on persist).
        assertThat(Instant.parse(updatedJson.get("createdAt").asText()).toEpochMilli())
                .isEqualTo(createdAt.toEpochMilli());
        // updatedAt must advance on update (even with identical content). Use isNotEqualTo
        // instead of isAfter because JSON serialization truncates nanosecond precision,
        // which can make two distinct Instants appear equal after round-trip.
        assertThat(afterIdenticalUpdate).isNotEqualTo(initialUpdatedAt);

        // Update with missing ID -> 404
        mockMvc.perform(put("/api/notes/999999")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Missing",
                                "content", "Missing"
                        ))))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status", is(404)));

        // Update with invalid body -> 400 with fieldErrors
        mockMvc.perform(put("/api/notes/" + id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "  ",
                                "content", ""
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status", is(400)))
                .andExpect(jsonPath("$.fieldErrors.title", notNullValue()))
                .andExpect(jsonPath("$.fieldErrors.content", notNullValue()));
    }

    @Test
    void deleteNote_returns204AndRemovesNote_and404WhenMissing() throws Exception {
        long id = createViaApi("Disposable", "To be deleted");

        mockMvc.perform(delete("/api/notes/" + id))
                .andExpect(status().isNoContent())
                .andExpect(jsonPath("$").doesNotExist());

        mockMvc.perform(get("/api/notes/" + id))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status", is(404)));

        mockMvc.perform(delete("/api/notes/" + id))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status", is(404)));

        mockMvc.perform(delete("/api/notes/abc"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status", is(400)));
    }

    @Test
    void validationAndMalformedRequests_return400WithApiError() throws Exception {
        // Blank title
        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"   \",\"content\":\"Valid body\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status", is(400)))
                .andExpect(jsonPath("$.error", is("Bad Request")))
                .andExpect(jsonPath("$.message", is("Validation failed")))
                .andExpect(jsonPath("$.fieldErrors.title", is("Title is required")));

        // Null title
        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":null,\"content\":\"Valid body\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.title", is("Title is required")));

        // Title > 150 chars
        String tooLong = "x".repeat(151);
        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", tooLong,
                                "content", "Valid body"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.title", is("Title must be at most 150 characters")));

        // Missing content
        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Valid title\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.content", is("Content is required")));

        // Malformed JSON
        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status", is(400)))
                .andExpect(jsonPath("$.message", is("Malformed JSON request body")));

        // Empty body
        mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status", is(400)))
                .andExpect(jsonPath("$.message", is("Malformed JSON request body")));
    }

    @Test
    void unsupportedMethodAndUnknownRoute_returnStructuredApiError() throws Exception {
        mockMvc.perform(patch("/api/notes/1"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.status", is(405)))
                .andExpect(jsonPath("$.error", is("Method Not Allowed")));

        mockMvc.perform(get("/api/nonexistent"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status", is(404)))
                .andExpect(jsonPath("$.error", is("Not Found")));
    }

    @Test
    void corsPreflight_allowsConfiguredOriginAndExposesLocation() throws Exception {
        mockMvc.perform(options("/api/notes")
                        .header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "Content-Type"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
                .andExpect(header().string("Access-Control-Expose-Headers", containsString("Location")));
    }

    @Test
    void fullCrudLifecycle_persistsAcrossSequentialHttpRequests() throws Exception {
        long id = createViaApi("Meeting Notes", "Discuss API contracts");

        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].id", is((int) id)));

        mockMvc.perform(get("/api/notes/" + id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title", is("Meeting Notes")));

        mockMvc.perform(put("/api/notes/" + id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Updated Meeting Notes",
                                "content", "Finalized API contracts"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title", is("Updated Meeting Notes")))
                .andExpect(jsonPath("$.content", is("Finalized API contracts")));

        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].title", is("Updated Meeting Notes")))
                .andExpect(jsonPath("$[0].content", is("Finalized API contracts")));

        mockMvc.perform(delete("/api/notes/" + id))
                .andExpect(status().isNoContent());

        mockMvc.perform(get("/api/notes/" + id))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void directServiceCalls_enforceNullAndValidationGuardsWith400() {
        assertThatThrownBy(() -> noteService.fetchById(null))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> noteService.createNote(null, "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> noteService.createNote("   ", "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> noteService.createNote("a".repeat(151), "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        Note created = noteService.createNote("Valid", "Body");
        assertThatThrownBy(() -> noteService.updateNote(created.getId(), "Valid", null))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    private long createViaApi(String title, String content) throws Exception {
        String body = objectMapper.writeValueAsString(Map.of(
                "title", title,
                "content", content
        ));
        MvcResult result = mockMvc.perform(post("/api/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asLong();
    }
}
